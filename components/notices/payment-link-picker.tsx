"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, Link2, RefreshCw, Search, Sparkles, WifiOff } from "lucide-react";
import Image from "next/image";
import { createContext, useContext, useState } from "react";
import { createPaymentLink, fetchPaymentOptions, type ApiCommonOptions, type Notice } from "@/lib/api";
import {
  defaultPaymentOptionKey,
  formatArs,
  orderPaymentOptions,
  paymentLinkErrorKind,
  paymentOptionDetail,
  paymentOptionLabel,
  type PaymentLinkResult,
  type PaymentOption,
  type PaymentOptionsResult
} from "@/lib/payment-links";

export type PaymentLinkPolicy = NonNullable<Notice["policies"]>;

export const RENEWAL_MESSAGE = "Parece que hay renovación de póliza, chequeá en el sistema.";
const UNAVAILABLE_MESSAGE = "No pudimos conectar con La Perseverancia.";

// De dónde salen las opciones y los links. En la app es la API real; la demo
// pública (/demo/avisos) pone respuestas de ejemplo y nunca llama a LPS.
export type PaymentLinksApi = {
  fetchOptions: (policyId: string, common: ApiCommonOptions) => Promise<PaymentOptionsResult>;
  createLink: (
    policyId: string,
    body: { optionKey: string; expectedTotal: number },
    common: ApiCommonOptions
  ) => Promise<PaymentLinkResult>;
};

const SERVER_PAYMENT_LINKS: PaymentLinksApi = { fetchOptions: fetchPaymentOptions, createLink: createPaymentLink };
const PaymentLinksApiContext = createContext<PaymentLinksApi>(SERVER_PAYMENT_LINKS);
export const PaymentLinksApiProvider = PaymentLinksApiContext.Provider;

export function usePaymentLinksApi(): PaymentLinksApi {
  return useContext(PaymentLinksApiContext);
}

// Opciones de pago de una póliza: solo lectura, se piden al abrir el flujo. Sin
// reintentos automáticos ni refetch al volver a la pestaña: cada consulta pega
// contra la página de La Perseverancia.
export function paymentOptionsQuery(
  policyId: string,
  common: ApiCommonOptions,
  api: PaymentLinksApi = SERVER_PAYMENT_LINKS
) {
  return {
    queryKey: ["payment-options", common.organizationSlug ?? "", policyId] as const,
    queryFn: () => api.fetchOptions(policyId, common),
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 2 * 60_000,
    refetchOnWindowFocus: false
  };
}

// Gesti investigando con la lupa: mientras se buscan las opciones y mientras se
// genera el link (S8).
function GestiInvestigating({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="sp-lps-investigating" role="status" aria-live="polite">
      <span className="sp-lps-gesti" aria-hidden="true">
        <Image src="/gesti/poses/gesti-review.webp" alt="" width={44} height={44} unoptimized />
        <span className="sp-lps-magnifier">
          <Search size={18} strokeWidth={2.6} />
        </span>
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-semibold text-slate-800">{title}</span>
        <span className="sp-lps-dots block text-[11.5px] text-slate-500">{detail}</span>
      </span>
    </div>
  );
}

function policyTitle(policy: PaymentLinkPolicy) {
  const plate = policy.vehicle_plate ? ` · ${policy.vehicle_plate}` : "";
  return `Póliza N° ${policy.policy_number}${plate}`;
}

/**
 * Link de pago de una póliza de La Perseverancia: busca las opciones al montarse,
 * deja elegir cuántas cuotas y genera el link solo con un clic explícito. El
 * estado vive por póliza (key = policy.id en el padre): nunca se cruza un link
 * de una póliza con otra.
 */
export function PaymentLinkPicker({
  policy,
  common,
  link,
  onLinkChange,
  onFailureChange
}: {
  policy: PaymentLinkPolicy;
  common: ApiCommonOptions;
  /** Link ya generado para esta póliza (o null). */
  link: string | null;
  onLinkChange: (policyId: string, url: string | null) => void;
  /** La generación falló (renovación o sin conexión): se copia el mensaje igualmente. */
  onFailureChange: (policyId: string, failed: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const api = usePaymentLinksApi();
  const query = useQuery(paymentOptionsQuery(policy.id, common, api));
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [amountsChanged, setAmountsChanged] = useState(false);

  const generate = useMutation({
    mutationFn: (option: PaymentOption) =>
      api.createLink(policy.id, { optionKey: option.key, expectedTotal: option.total }, common)
  });

  const options = query.data ? orderPaymentOptions(query.data.options) : [];
  const selected =
    options.find((option) => option.key === selectedKey) ??
    options.find((option) => option.key === (query.data ? defaultPaymentOptionKey(query.data) : null)) ??
    null;

  const handleGenerate = () => {
    if (!selected) return;
    setAmountsChanged(false);
    onFailureChange(policy.id, false);
    generate.mutate(selected, {
      onSuccess: (result) => onLinkChange(policy.id, result.url),
      onError: (error) => {
        if (paymentLinkErrorKind(error) === "changed") {
          // Los montos cambiaron entre que se vieron y se pidió el link: se
          // vuelven a buscar y se avisa antes de generar de nuevo.
          setAmountsChanged(true);
          generate.reset();
          void queryClient.invalidateQueries({ queryKey: paymentOptionsQuery(policy.id, common, api).queryKey });
          return;
        }
        onFailureChange(policy.id, true);
      }
    });
  };

  const chooseAnother = () => {
    generate.reset();
    onLinkChange(policy.id, null);
  };

  const retryOptions = () => {
    onFailureChange(policy.id, false);
    void query.refetch();
  };

  const header = (
    <div className="flex items-center justify-between gap-2">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
        <Link2 size={12} className="shrink-0" />
        <span className="truncate">Link de pago · {policyTitle(policy)}</span>
      </span>
    </div>
  );

  // 1) Buscando opciones.
  if (query.isPending || (query.isFetching && !query.data)) {
    return (
      <section className="sp-lps-picker">
        {header}
        <GestiInvestigating title="Investigando link de pago…" detail="Consultando La Perseverancia" />
      </section>
    );
  }

  // 2) No se pudieron buscar las opciones.
  if (query.isError) {
    const kind = paymentLinkErrorKind(query.error);
    return (
      <section className="sp-lps-picker">
        {header}
        {kind === "unsupported" ? (
          <p className="m-0 text-xs text-slate-500">Esta póliza no tiene link de pago automático.</p>
        ) : kind === "renewal" ? (
          <RenewalCard />
        ) : (
          <UnavailableCard onRetry={retryOptions} retrying={query.isFetching} />
        )}
      </section>
    );
  }

  // 3) Link generado: "boom".
  if (link) {
    return (
      <section className="sp-lps-picker">
        {header}
        <div className="sp-lps-success" role="status">
          <span className="sp-lps-success-check" aria-hidden="true">
            <Check size={16} strokeWidth={3} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-semibold text-emerald-800">
              ¡Link listo! Ya está en el mensaje
            </span>
            <a
              href={link}
              target="_blank"
              rel="noreferrer noopener"
              className="block truncate text-[11.5px] text-emerald-700 underline decoration-emerald-300 underline-offset-2"
              title={link}
            >
              {link}
            </a>
          </span>
          <button
            type="button"
            className="shrink-0 rounded-lg px-2 py-1 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100"
            onClick={chooseAnother}
          >
            Cambiar
          </button>
        </div>
      </section>
    );
  }

  // 4) Generando el link.
  if (generate.isPending) {
    return (
      <section className="sp-lps-picker">
        {header}
        <GestiInvestigating title="Generando link…" detail="Extrayendo el link de Mercado Pago" />
      </section>
    );
  }

  const generateErrorKind = generate.isError ? paymentLinkErrorKind(generate.error) : null;

  // 5) Elegir cuántas cuotas.
  return (
    <section className="sp-lps-picker">
      {header}
      {amountsChanged ? (
        <p className="m-0 rounded-lg bg-blue-50 px-3 py-2 text-xs leading-relaxed text-blue-700" role="status">
          Los montos cambiaron en La Perseverancia. Revisá las opciones actualizadas y volvé a generar el link.
        </p>
      ) : null}
      {options.length === 0 ? (
        <p className="m-0 text-xs text-slate-500">La Perseverancia no muestra cuotas pendientes para esta póliza.</p>
      ) : (
        <div className="sp-lps-options" role="radiogroup" aria-label="Opciones de pago">
          {options.map((option) => {
            const isSelected = option.key === selected?.key;
            const isContado = option.kind === "contado";
            return (
              <button
                key={option.key}
                type="button"
                role="radio"
                aria-checked={isSelected}
                className={`sp-lps-option${isSelected ? " is-selected" : ""}${isContado ? " is-contado" : ""}`}
                onClick={() => setSelectedKey(option.key)}
                disabled={query.isFetching}
              >
                <span className="sp-lps-option-radio" aria-hidden="true" />
                <span className="min-w-0 flex-1 text-left">
                  <span className="flex items-center gap-1.5 text-[13px] font-semibold text-slate-800">
                    {paymentOptionLabel(option)}
                    {isContado ? <span className="sp-lps-tag">Pago total</span> : null}
                  </span>
                  <span className="block text-[11.5px] text-slate-500">{paymentOptionDetail(option)}</span>
                </span>
                <span className="shrink-0 text-[13px] font-bold tabular-nums text-slate-900">{formatArs(option.total)}</span>
              </button>
            );
          })}
        </div>
      )}
      {generateErrorKind === "renewal" ? <RenewalCard /> : null}
      {generateErrorKind === "unavailable" || generateErrorKind === "unsupported" ? (
        <UnavailableCard onRetry={handleGenerate} retrying={false} />
      ) : null}
      {options.length > 0 && generateErrorKind === null ? (
        <button
          type="button"
          className="sp-lps-generate"
          onClick={handleGenerate}
          disabled={!selected || query.isFetching}
        >
          <Sparkles size={14} />
          Generar link{selected ? ` · ${formatArs(selected.total)}` : ""}
        </button>
      ) : null}
    </section>
  );
}

function RenewalCard() {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800" role="alert">
      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      <span>{RENEWAL_MESSAGE}</span>
    </div>
  );
}

function UnavailableCard({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700" role="alert">
      <WifiOff size={14} className="shrink-0 text-slate-500" />
      <span className="flex-1">{UNAVAILABLE_MESSAGE} Podés reintentar o copiar el mensaje igualmente.</span>
      <button
        type="button"
        className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white px-2 py-1 font-semibold text-slate-700 ring-1 ring-slate-200 transition-colors hover:bg-slate-100 disabled:opacity-60"
        onClick={onRetry}
        disabled={retrying}
      >
        <RefreshCw size={12} className={retrying ? "animate-spin" : undefined} />
        Reintentar
      </button>
    </div>
  );
}
