import "server-only";
import {
  ConflictException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException
} from "@/server/core/http-errors";
import { Logger } from "@/server/core/logger";
import type { SupabaseService } from "@/server/core/supabase";
import { supabaseError } from "@/server/core/supabase-error";
import {
  LPS_LOOKUP_FAILED,
  isPerseveranciaInsurer,
  type PaymentLinkResult,
  type PaymentOptionsResult
} from "@/lib/payment-links";
import {
  LpsClient,
  LpsLookupError,
  LpsUnavailableError,
  matchPolicy,
  normalizePolicyNumber,
  normalizeSectionName,
  optionsFromInstallments,
  type LpsSession
} from "./lps";
import type { CreatePaymentLinkDto } from "./schemas";

const RENEWAL_MESSAGE = "Parece que hay renovación de póliza, chequeá en el sistema.";

type PolicyRow = {
  id: string;
  policy_number: string;
  branch: string;
  is_active: boolean;
  insurance_companies: { name: string } | { name: string }[] | null;
};

// Cada operación lee la póliza de NUESTRA base (por id y organización) y vuelve a consultar
// LPS en el momento: el cliente nunca manda números de cuota, cupones ni montos que se usen
// para generar el link. Así no hay forma de mezclar la póliza de un asegurado con otra.
export class PaymentLinksService {
  private readonly logger = new Logger(PaymentLinksService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly lps: LpsClient = new LpsClient()
  ) {}

  async getOptions(organizationId: string, policyId: string): Promise<PaymentOptionsResult> {
    const policy = await this.loadPolicy(organizationId, policyId);
    const { session, sectionCode, sectionName, policyNumber } = await this.openFor(policy);
    const matched = await this.lookup(session, sectionCode, sectionName, policyNumber);
    const { options } = optionsFromInstallments(matched.installments);
    if (options.length === 0) throw this.lookupFailed();
    return { policyNumber, sectionName, options, defaultKey: options[0]!.key };
  }

  async createLink(
    organizationId: string,
    policyId: string,
    input: CreatePaymentLinkDto
  ): Promise<PaymentLinkResult> {
    const policy = await this.loadPolicy(organizationId, policyId);
    const { session, sectionCode, sectionName, policyNumber } = await this.openFor(policy);
    const matched = await this.lookup(session, sectionCode, sectionName, policyNumber);
    const { options, picks } = optionsFromInstallments(matched.installments);
    const option = options.find((item) => item.key === input.optionKey);
    const chosen = picks.get(input.optionKey);
    if (!option || !chosen) {
      throw new ConflictException({
        statusCode: 409,
        code: "payment_option_changed",
        message: "Las cuotas cambiaron. Volvé a consultar las opciones."
      });
    }
    if (Math.round(option.total * 100) !== Math.round(input.expectedTotal * 100)) {
      throw new ConflictException({
        statusCode: 409,
        code: "payment_option_changed",
        message: "El monto cambió desde que lo consultaste. Volvé a consultar las opciones."
      });
    }
    try {
      const url = await this.lps.createPaymentLink(session, {
        sectionCode,
        entry: matched.entry,
        installments: chosen
      });
      return { url, total: option.total, optionKey: option.key, policyNumber };
    } catch (error) {
      throw this.mapLpsError(error);
    }
  }

  private async loadPolicy(organizationId: string, policyId: string): Promise<PolicyRow> {
    const { data, error } = await this.supabase.admin
      .from("policies")
      .select("id,policy_number,branch,is_active,insurance_companies!policies_insurance_company_fk(name)")
      .eq("organization_id", organizationId)
      .eq("id", policyId)
      .is("deleted_at", null)
      .maybeSingle();
    if (error) {
      throw supabaseError(this.logger, "paymentLinks.loadPolicy", error, "No se pudo leer la póliza.");
    }
    if (!data) throw new NotFoundException("Póliza no encontrada.");
    const policy = data as PolicyRow;
    const company = Array.isArray(policy.insurance_companies)
      ? policy.insurance_companies[0]
      : policy.insurance_companies;
    if (!isPerseveranciaInsurer(company?.name)) {
      throw new UnprocessableEntityException({
        statusCode: 422,
        code: "insurer_not_supported",
        message: "El link de pago solo está disponible para pólizas de La Perseverancia."
      });
    }
    return policy;
  }

  private async openFor(policy: PolicyRow) {
    const policyNumber = normalizePolicyNumber(policy.policy_number);
    if (!policyNumber) throw this.lookupFailed();
    let session: LpsSession;
    try {
      session = await this.lps.openSession();
    } catch (error) {
      throw this.mapLpsError(error);
    }
    const sectionName = normalizeSectionName(policy.branch);
    const sectionCode = session.sections.get(sectionName);
    if (sectionCode === undefined) throw this.lookupFailed();
    return { session, sectionCode, sectionName, policyNumber };
  }

  private async lookup(session: LpsSession, sectionCode: number, sectionName: string, policyNumber: string) {
    try {
      const response = await this.lps.searchInstallments(session, sectionCode, policyNumber);
      return matchPolicy(response, { sectionName, policyNumber });
    } catch (error) {
      throw this.mapLpsError(error);
    }
  }

  private lookupFailed() {
    return new UnprocessableEntityException({
      statusCode: 422,
      code: LPS_LOOKUP_FAILED,
      message: RENEWAL_MESSAGE
    });
  }

  private mapLpsError(error: unknown) {
    if (error instanceof LpsLookupError) {
      this.logger.warn(`LPS lookup failed: ${error.message}`);
      return this.lookupFailed();
    }
    if (error instanceof LpsUnavailableError) {
      this.logger.warn(`LPS unavailable: ${error.message}`);
      return new HttpException(
        {
          statusCode: 502,
          code: "lps_unavailable",
          message: "No pudimos conectar con La Perseverancia. Probá de nuevo en un rato."
        },
        502
      );
    }
    return error;
  }
}
