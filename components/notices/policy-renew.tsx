"use client";

import { Check, Copy, Loader2, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

// Copiar número y Renovó, a la vista al lado del número de póliza (en el
// detalle del aviso y en las pólizas del asegurado). Renovó no abre otro modal:
// despliega el formulario en el lugar (ver RenewPolicyInline).
export function PolicyNumberTools({
  policyNumber,
  isRenewing,
  onRenew
}: {
  policyNumber: string;
  isRenewing: boolean;
  onRenew: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => () => window.clearTimeout(timerRef.current ?? undefined), []);

  const copy = () => {
    void navigator.clipboard
      .writeText(policyNumber)
      .then(() => {
        setCopied(true);
        window.clearTimeout(timerRef.current ?? undefined);
        timerRef.current = window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => undefined);
  };

  const CopyIcon = copied ? Check : Copy;
  const copyLabel = copied ? "Número copiado" : `Copiar número de póliza ${policyNumber}`;

  return (
    <span className="sp-policy-number-tools">
      <button
        type="button"
        className={`sp-policy-copy${copied ? " is-copied" : ""}`}
        onClick={copy}
        aria-label={copyLabel}
        title={copied ? "Copiado" : "Copiar número"}
      >
        <CopyIcon size={14} />
      </button>
      <button
        type="button"
        className={`sp-renew-policy${isRenewing ? " is-active" : ""}`}
        onClick={onRenew}
        aria-expanded={isRenewing}
      >
        <RefreshCw size={13} />
        Renovó
      </button>
      <span className="sr-only" role="status">
        {copied ? "Número copiado" : ""}
      </span>
    </span>
  );
}

// Pide el número nuevo de una póliza renovada, dentro de la misma tarjeta (sin
// modal encima). El número viejo queda guardado en la póliza (lo hace el
// servidor); acá solo se valida lo evidente y se muestra el motivo si el
// servidor lo rechaza (por ejemplo, número ya usado).
export function RenewPolicyInline({
  currentNumber,
  onClose,
  onRenew
}: {
  currentNumber: string;
  onClose: () => void;
  onRenew: (policyNumber: string) => Promise<unknown>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  const errorId = useId();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isPending) return;
    const next = value.trim();
    if (!next) {
      setError("Ingresá el nuevo número de póliza.");
      return;
    }
    if (next === currentNumber) {
      setError("El nuevo número es igual al actual.");
      return;
    }
    setError(null);
    setIsPending(true);
    try {
      await onRenew(next);
      onClose();
    } catch (renewError) {
      setError(renewError instanceof Error ? renewError.message : "No se pudo registrar la renovación.");
      setIsPending(false);
    }
  };

  return (
    <form
      className="sp-renew-inline"
      onSubmit={(event) => void submit(event)}
      onKeyDown={(event) => {
        // Escape cierra solo el formulario, no el modal que lo contiene.
        if (event.key === "Escape" && !isPending) {
          event.stopPropagation();
          onClose();
        }
      }}
      noValidate
    >
      <label className="sp-renew-inline-field">
        <span>
          Nuevo número <em>(el #{currentNumber} queda como anterior)</em>
        </span>
        <input
          autoFocus
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
          }}
          maxLength={120}
          placeholder="Número de la póliza renovada"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          disabled={isPending}
        />
      </label>
      {error ? (
        <p id={errorId} role="alert" className="m-0 text-[13px] font-medium text-red-700">
          {error}
        </p>
      ) : null}
      <div className="sp-renew-inline-actions">
        <button type="button" className="sp-secondary-action" onClick={onClose} disabled={isPending}>
          Cancelar
        </button>
        <button type="submit" className="sp-primary-action" disabled={isPending}>
          {isPending ? <Loader2 size={14} className="animate-spin" /> : null}
          Guardar
        </button>
      </div>
    </form>
  );
}
