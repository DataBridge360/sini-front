"use client";

import { useQueries } from "@tanstack/react-query";
import { Check, ChevronDown, Copy, Link2, MessageSquareText, Unlink, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ApiCommonOptions, Notice } from "@/lib/api";
import { buildNoticeReminderMessage, perseveranciaPoliciesOf } from "@/lib/notices";
import { paymentLinkErrorKind } from "@/lib/payment-links";
import { PaymentLinkPicker, paymentOptionsQuery, usePaymentLinksApi } from "@/components/notices/payment-link-picker";
import { WhatsAppPreview } from "@/components/notices/whatsapp-preview";

const COPIED_MS = 2200;

/**
 * Botón "Copiar mensaje" con un estado de éxito animado: se vuelve verde, el
 * ícono pasa a un check que "salta" y dice "¡Mensaje copiado!". Las animaciones
 * viven en globals.css y respetan prefers-reduced-motion.
 */
export function CopyMessageButton({
  message,
  label = "Copiar mensaje",
  className = ""
}: {
  message: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    []
  );

  const copy = () => {
    void navigator.clipboard
      .writeText(message)
      .then(() => {
        setCopied(true);
        if (timer.current !== null) window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => setCopied(false), COPIED_MS);
      })
      .catch(() => undefined);
  };

  return (
    <button
      type="button"
      className={`sp-copy-message${copied ? " is-copied" : ""} ${className}`.trim()}
      onClick={copy}
      aria-live="polite"
    >
      <span className="sp-copy-message-icon" aria-hidden="true">
        {copied ? <Check size={14} strokeWidth={3} /> : <Copy size={13} />}
      </span>
      <span key={copied ? "copied" : "idle"} className="sp-copy-message-label">
        {copied ? "¡Mensaje copiado!" : label}
      </span>
    </button>
  );
}

/** "Ver vista previa": cerrada por defecto, se despliega suave. */
export function MessagePreviewToggle({ message }: { message: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col">
      <button
        type="button"
        className="inline-flex w-fit items-center gap-1 rounded text-[11.5px] font-semibold text-slate-600 transition-colors hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)]"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDown size={13} className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
        {open ? "Ocultar vista previa" : "Ver vista previa"}
      </button>
      <div className={`sp-collapse${open ? " is-open" : ""}`} aria-hidden={!open} inert={!open}>
        <div className="sp-collapse-inner">
          <div className="pt-2">
            <WhatsAppPreview message={message} />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Mensaje para el asegurado con los links de pago de La Perseverancia: un
 * selector por póliza de esa aseguradora (ninguno para las demás), el botón de
 * copiar y la vista previa opcional. Los links se guardan por id de póliza y se
 * descartan al desmontarse (cerrar el diálogo).
 */
export function NoticeMessageComposer({
  notices,
  senderName,
  common,
  withPaymentLinks = true
}: {
  notices: Notice[];
  senderName: string;
  common: ApiCommonOptions;
  /** false: mensaje sin link de pago, sin consultar a La Perseverancia. */
  withPaymentLinks?: boolean;
}) {
  const [links, setLinks] = useState<Record<string, string>>({});
  const [generateFailed, setGenerateFailed] = useState<Record<string, boolean>>({});
  const policies = withPaymentLinks ? perseveranciaPoliciesOf(notices) : [];
  // Mismas claves que usa cada selector: TanStack Query comparte la consulta.
  const paymentLinksApi = usePaymentLinksApi();
  const optionQueries = useQueries({
    queries: policies.map((policy) => paymentOptionsQuery(policy.id, common, paymentLinksApi))
  });

  const message = buildNoticeReminderMessage(notices, senderName, withPaymentLinks ? links : undefined);
  const lookupFailed = optionQueries.some(
    (query) => query.isError && paymentLinkErrorKind(query.error) !== "unsupported"
  );
  const failed = lookupFailed || policies.some((policy) => generateFailed[policy.id] && !links[policy.id]);

  const setLink = (policyId: string, url: string | null) =>
    setLinks((current) => {
      const next = { ...current };
      if (url) next[policyId] = url;
      else delete next[policyId];
      return next;
    });
  const setFailed = (policyId: string, value: boolean) =>
    setGenerateFailed((current) => (current[policyId] === value ? current : { ...current, [policyId]: value }));

  return (
    <div className="flex flex-col gap-3">
      {policies.map((policy) => (
        <PaymentLinkPicker
          key={policy.id}
          policy={policy}
          common={common}
          link={links[policy.id] ?? null}
          onLinkChange={setLink}
          onFailureChange={setFailed}
        />
      ))}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <CopyMessageButton
          message={message}
          label={failed ? "Copiar mensaje igualmente" : "Copiar mensaje"}
        />
      </div>
      <MessagePreviewToggle message={message} />
    </div>
  );
}

/**
 * Pasos del mensaje: "ask" pregunta si va con link de pago (solo La
 * Perseverancia), después se arma con o sin link.
 */
export type MessageMode = "ask" | "with-link" | "without-link";

/** Primer paso al tocar "Generar mensaje": preguntar solo si hay pólizas de La Perseverancia. */
export function initialMessageMode(notices: Notice[]): MessageMode {
  return perseveranciaPoliciesOf(notices).length > 0 ? "ask" : "without-link";
}

/** Botón "Generar mensaje", va al lado de "Marcar avisado". */
export function GenerateMessageButton({ onClick, className = "" }: { onClick: () => void; className?: string }) {
  return (
    <button type="button" className={`sp-generate-message ${className}`.trim()} onClick={onClick}>
      <MessageSquareText size={14} />
      Generar mensaje
    </button>
  );
}

/**
 * Panel del mensaje para el asegurado. Con pólizas de La Perseverancia primero
 * pregunta si va con link de pago: "No" arma el mensaje sin link y "Sí" sigue
 * el flujo de opciones y generación del link. Las demás aseguradoras arman el
 * mensaje directo.
 */
export function GeneratedMessagePanel({
  notices,
  senderName,
  common,
  mode,
  onModeChange,
  onClose
}: {
  notices: Notice[];
  senderName: string;
  common: ApiCommonOptions;
  mode: MessageMode;
  onModeChange: (mode: MessageMode) => void;
  onClose: () => void;
}) {
  const canLink = perseveranciaPoliciesOf(notices).length > 0;

  return (
    <div className="sp-composer-panel flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">Mensaje para el asegurado</span>
          {mode !== "ask" && canLink ? (
            <span className={`sp-message-mode-chip${mode === "with-link" ? " is-link" : ""}`}>
              {mode === "with-link" ? <Link2 size={10} /> : <Unlink size={10} />}
              {mode === "with-link" ? "con link de pago" : "sin link"}
            </span>
          ) : null}
        </span>
        <span className="flex items-center gap-3">
          {mode !== "ask" && canLink ? (
            <button type="button" className="sp-panel-link" onClick={() => onModeChange("ask")}>
              Cambiar
            </button>
          ) : null}
          <button type="button" className="sp-panel-link" onClick={onClose}>
            <X size={11} />
            Ocultar
          </button>
        </span>
      </div>

      {mode === "ask" ? (
        <div className="sp-message-choice" role="group" aria-label="¿Incluir link de pago?">
          <p className="m-0 text-[13px] font-semibold text-slate-800">¿Incluir link de pago?</p>
          <p className="m-0 text-xs leading-relaxed text-slate-600">
            La Perseverancia permite generar el link de Mercado Pago y sumarlo al mensaje.
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" className="sp-message-choice-option is-primary" onClick={() => onModeChange("with-link")}>
              <Link2 size={14} />
              Sí, con link de pago
            </button>
            <button type="button" className="sp-message-choice-option" onClick={() => onModeChange("without-link")}>
              <Unlink size={14} />
              No, sin link
            </button>
          </div>
        </div>
      ) : (
        <NoticeMessageComposer
          key={mode}
          notices={notices}
          senderName={senderName}
          common={common}
          withPaymentLinks={mode === "with-link"}
        />
      )}
    </div>
  );
}
