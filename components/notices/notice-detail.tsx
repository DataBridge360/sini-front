"use client";

import { useQueries } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CheckCircle,
  FileText,
  Layers,
  Link2,
  Loader2,
  Mail,
  MessageSquareText,
  Phone,
  RefreshCw,
  RotateCcw,
  Unlink
} from "lucide-react";
import { useState } from "react";
import { intervalLabel, type ApiCommonOptions, type Notice } from "@/lib/api";
import { readView, writeView } from "@/lib/browser";
import { capitalizeFirst, formatDate, getDaysUntilDue } from "@/lib/format";
import {
  buildNoticeReminderMessage,
  describeNoticeHandlingLine,
  noticeActionsFor,
  noticeContactOf,
  noticeStatusPill,
  pendingNotices,
  perseveranciaPoliciesOf,
  recentHandlingByOther,
  type NoticeContact
} from "@/lib/notices";
import { paymentLinkErrorKind } from "@/lib/payment-links";
import { previousNumbersLabel } from "@/lib/policy-numbers";
import type { NoticeNoteApi } from "@/lib/shell-types";
import {
  ClientNote,
  CopyContactButton,
  DueChip,
  NoticeHandledLine,
  NoticeNotes,
  RecentHandlingBanner
} from "@/components/notices/shared";
import { CopyMessageButton, MessagePreviewToggle } from "@/components/notices/notice-message-composer";
import { PaymentLinkPicker, paymentOptionsQuery, usePaymentLinksApi } from "@/components/notices/payment-link-picker";
import { WhatsAppPreview } from "@/components/notices/whatsapp-preview";
import { Modal } from "@/components/ui/modal";

// Detalle de uno o varios avisos del mismo asegurado. Todo lo que se hace desde
// acá (mensaje con link de pago, marcar avisado, registrar pago, renovar,
// volver atrás) pasa dentro del mismo detalle: nunca se abre un modal encima de
// otro. Los botones de acción van siempre a la derecha.
//
// Hay tres diseños para elegir uno (selector D / E / F, temporal):
// - D, compacto: una columna, las pólizas en filas cortas y la barra de
//   acciones fija abajo. Las tareas se abren dentro de la fila o reemplazan el
//   contenido (el mensaje), con "Atrás" para volver.
// - E, panel de trabajo: modal ancho. A la izquierda el asegurado y sus
//   pólizas, a la derecha el panel donde pasa cada tarea.
// - F, panel lateral: el detalle entra desde la derecha a pantalla completa de
//   alto, con una póliza a la vez (pestañas) y las tareas como pantallas.

export type DetailVariant = "d" | "e" | "f";
const DETAIL_VARIANT_KEY = "sp-notice-detail-variant-v2";
const DETAIL_VARIANTS: { id: DetailVariant; label: string; hint: string }[] = [
  { id: "d", label: "D", hint: "Compacto: una columna y acciones fijas abajo a la derecha" },
  { id: "e", label: "E", hint: "Panel de trabajo: datos a la izquierda, tareas a la derecha" },
  { id: "f", label: "F", hint: "Panel lateral: entra desde la derecha, una póliza a la vez" }
];

function readDetailVariant(): DetailVariant {
  const stored = readView<string>(DETAIL_VARIANT_KEY, "d");
  return stored === "e" || stored === "f" ? stored : "d";
}

type RowTaskKind = "pay" | "renew" | "revert";
type DetailTask = { kind: "message" } | { kind: "notify" } | { kind: RowTaskKind; noticeId: string };

export type NoticeDetailProps = {
  notices: Notice[] | null;
  noteApi: NoticeNoteApi;
  common: ApiCommonOptions;
  now: number;
  markingNoticeId: string | null;
  payingNoticeId: string | null;
  revertingNoticeId: string | null;
  onNotified: (id: string) => void;
  onRevert: (id: string) => void;
  onPay: (id: string, months: number) => Promise<unknown>;
  onRenewPolicy: (policyId: string, policyNumber: string) => Promise<unknown>;
  onViewPolicy: (notice: Notice) => void;
  onClose: () => void;
};

export function NoticeDetailModal(props: NoticeDetailProps) {
  const { notices, onClose } = props;
  const [variant, setVariant] = useState<DetailVariant>(readDetailVariant);
  if (!notices || notices.length === 0) {
    return (
      <Modal title="Detalle del aviso" isOpen={false} onClose={onClose}>
        <div />
      </Modal>
    );
  }
  const changeVariant = (next: DetailVariant) => {
    setVariant(next);
    writeView(DETAIL_VARIANT_KEY, next);
  };
  // La key reinicia la tarea abierta al cambiar de diseño.
  return <NoticeDetailBody key={variant} {...props} notices={notices} variant={variant} onVariantChange={changeVariant} />;
}

function DetailVariantSwitch({ value, onChange }: { value: DetailVariant; onChange: (value: DetailVariant) => void }) {
  return (
    <span className="sp-variant-switch" role="radiogroup" aria-label="Diseño del detalle (prueba)">
      <span className="sp-variant-switch-label" aria-hidden="true">Diseño</span>
      {DETAIL_VARIANTS.map((variant) => (
        <button
          key={variant.id}
          type="button"
          role="radio"
          aria-checked={value === variant.id}
          title={variant.hint}
          aria-label={`Diseño ${variant.label}: ${variant.hint}`}
          className={value === variant.id ? "is-active" : undefined}
          onClick={() => onChange(variant.id)}
        >
          {variant.label}
        </button>
      ))}
    </span>
  );
}

function NoticeDetailBody({
  notices,
  noteApi,
  common,
  now,
  markingNoticeId,
  payingNoticeId,
  revertingNoticeId,
  onNotified,
  onRevert,
  onPay,
  onRenewPolicy,
  onViewPolicy,
  onClose,
  variant,
  onVariantChange
}: NoticeDetailProps & {
  notices: Notice[];
  variant: DetailVariant;
  onVariantChange: (variant: DetailVariant) => void;
}) {
  const [task, setTask] = useState<DetailTask | null>(null);
  const [tab, setTab] = useState(0);
  const first = notices[0]!;
  const client = first.policies?.clients;
  const contact = noticeContactOf(client);
  const pending = pendingNotices(notices);
  const canMessage = notices.some((notice) => notice.status !== "pagado");
  const currentUserId = noteApi.currentUserId || null;
  const title = notices.length > 1 ? `Detalle de ${notices.length} avisos` : "Detalle del aviso";
  const firstName = client?.full_name?.trim().split(/\s+/)[0] ?? "el asegurado";

  // Una tarea deja de valer si el aviso cambió mientras tanto (otra persona lo
  // avisó o lo cobró, o se terminó de guardar): se vuelve al detalle.
  const taskNotice = task && "noticeId" in task ? notices.find((notice) => notice.id === task.noticeId) ?? null : null;
  const activeTask: DetailTask | null = !task
    ? null
    : task.kind === "message"
      ? canMessage
        ? task
        : null
      : task.kind === "notify"
        ? pending.length > 0
          ? task
          : null
        : !taskNotice
          ? null
          : task.kind === "pay"
            ? taskNotice.status === "avisado"
              ? task
              : null
            : task.kind === "revert"
              ? taskNotice.status !== "avisar"
                ? task
                : null
              : task;

  const closeTask = () => setTask(null);
  const openRowTask = (kind: RowTaskKind, notice: Notice) => setTask({ kind, noticeId: notice.id });

  const confirmNotify = () => {
    pending.forEach((notice) => onNotified(notice.id));
    closeTask();
  };

  const wizard = useMessageWizard({
    notices,
    senderName: noteApi.currentUserName,
    common,
    enabled: activeTask?.kind === "message",
    onExit: closeTask,
    onNotify: pending.length > 0 ? () => setTask({ kind: "notify" }) : null
  });

  const header = (
    <DetailHeader
      name={client?.full_name ?? "Sin cliente"}
      notices={notices}
      first={first}
    />
  );
  const banners = notices.flatMap((notice) => {
    const handling = recentHandlingByOther(notice, currentUserId, now);
    return handling
      ? [
          <RecentHandlingBanner
            key={notice.id}
            handling={handling}
            now={now}
            policyNumber={notice.policies?.policy_number}
            variant="modal"
          />
        ]
      : [];
  });
  const contactStrip = contact ? <ContactStrip contact={contact} /> : null;
  const note = <ClientNote note={client?.notes} />;

  // Formulario de la tarea de una póliza (pago, renovar, volver atrás).
  const rowTaskCard = (notice: Notice) => {
    if (!activeTask || !("noticeId" in activeTask) || activeTask.noticeId !== notice.id) return null;
    if (activeTask.kind === "pay") {
      return (
        <PayTaskCard
          notice={notice}
          isPaying={payingNoticeId === notice.id}
          onCancel={closeTask}
          onConfirm={async (months) => {
            await onPay(notice.id, months);
            closeTask();
          }}
        />
      );
    }
    if (activeTask.kind === "renew") {
      return (
        <RenewTaskCard
          currentNumber={notice.policies?.policy_number ?? ""}
          onCancel={closeTask}
          onRenew={async (policyNumber) => {
            if (!notice.policies?.id) return;
            await onRenewPolicy(notice.policies.id, policyNumber);
            closeTask();
          }}
        />
      );
    }
    return (
      <RevertTaskCard
        notice={notice}
        isBusy={revertingNoticeId === notice.id}
        onCancel={closeTask}
        onConfirm={() => {
          onRevert(notice.id);
          closeTask();
        }}
      />
    );
  };

  const policyRow = (notice: Notice, inlineTask: boolean) => (
    <PolicyRow
      key={notice.id}
      notice={notice}
      noteApi={noteApi}
      now={now}
      busy={markingNoticeId === notice.id || payingNoticeId === notice.id || revertingNoticeId === notice.id}
      activeKind={activeTask && "noticeId" in activeTask && activeTask.noticeId === notice.id ? activeTask.kind : null}
      onTask={(kind) => openRowTask(kind, notice)}
      onViewPolicy={() => onViewPolicy(notice)}
    >
      {inlineTask ? rowTaskCard(notice) : null}
    </PolicyRow>
  );

  const notifyLabel = pending.length > 1 ? `Marcar avisados (${pending.length})` : "Marcar avisado";
  const mainButtons = (
    <>
      {canMessage ? (
        <button type="button" className="sp-generate-message" onClick={() => setTask({ kind: "message" })}>
          <MessageSquareText size={15} />
          Generar mensaje
        </button>
      ) : null}
      {pending.length > 0 ? (
        <button type="button" className="sp-primary-action" onClick={() => setTask({ kind: "notify" })}>
          <Bell size={14} />
          {notifyLabel}
        </button>
      ) : null}
    </>
  );
  const hasMainButtons = canMessage || pending.length > 0;

  const notifyConfirm = (
    <NotifyConfirmBar
      clientName={firstName}
      pending={pending}
      isBusy={pending.some((notice) => markingNoticeId === notice.id)}
      onCancel={closeTask}
      onConfirm={confirmNotify}
    />
  );

  const headerSlot = (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <h2 className="m-0 min-w-0 truncate text-lg font-semibold text-slate-950">{title}</h2>
      <DetailVariantSwitch value={variant} onChange={onVariantChange} />
    </span>
  );

  // ---------- Diseño E: panel de trabajo a la derecha ----------
  if (variant === "e") {
    let panelTitle = `Avisar a ${firstName}`;
    let panelBody: React.ReactNode;
    let panelFooter: React.ReactNode = hasMainButtons ? mainButtons : null;
    if (activeTask?.kind === "message") {
      panelTitle = wizard.title;
      panelBody = wizard.body;
      panelFooter = wizard.footer;
    } else if (activeTask?.kind === "notify") {
      panelTitle = pending.length > 1 ? "Marcar avisados" : "Marcar avisado";
      panelBody = <NotifySummary pending={pending} clientName={client?.full_name ?? "el asegurado"} />;
      panelFooter = notifyConfirm;
    } else if (activeTask && taskNotice) {
      panelTitle = `Póliza N° ${taskNotice.policies?.policy_number ?? "s/n"}`;
      panelBody = rowTaskCard(taskNotice);
      panelFooter = null;
    } else {
      panelBody = (
        <IdlePanel
          notices={notices}
          senderName={noteApi.currentUserName}
          pendingCount={pending.length}
          canMessage={canMessage}
        />
      );
    }

    return (
      <Modal title={title} isOpen closeOnEscape size="wide" onClose={onClose} headerSlot={headerSlot} bodyClassName="sp-detail-shell">
        <div className="sp-detail-split">
          <div className="sp-detail-split-main">
            {header}
            {contactStrip}
            {banners}
            {note}
            <div className="flex flex-col gap-2.5">{notices.map((notice) => policyRow(notice, false))}</div>
          </div>
          <aside className="sp-detail-split-panel" aria-label="Panel de trabajo">
            <p className="sp-detail-panel-title">{panelTitle}</p>
            <div className="sp-detail-panel-body">{panelBody}</div>
            {panelFooter ? <div className="sp-detail-footer is-panel">{panelFooter}</div> : null}
          </aside>
        </div>
      </Modal>
    );
  }

  // ---------- Diseño F: panel lateral, una póliza a la vez ----------
  if (variant === "f") {
    const index = Math.min(tab, notices.length - 1);
    const current = notices[index]!;
    let content: React.ReactNode;
    let footer: React.ReactNode = hasMainButtons ? mainButtons : null;
    if (activeTask?.kind === "message") {
      content = (
        <>
          <p className="sp-detail-panel-title">{wizard.title}</p>
          {wizard.body}
        </>
      );
      footer = wizard.footer;
    } else {
      content = (
        <>
          {banners}
          {notices.length > 1 ? (
            <div className="sp-policy-tabs" role="tablist" aria-label="Pólizas">
              {notices.map((notice, position) => (
                <button
                  key={notice.id}
                  type="button"
                  role="tab"
                  aria-selected={position === index}
                  className={`sp-policy-tab${position === index ? " is-active" : ""}`}
                  onClick={() => setTab(position)}
                >
                  <span className={`sp-policy-tab-dot is-${notice.status}`} aria-hidden="true" />
                  <span className="truncate">N° {notice.policies?.policy_number ?? "s/n"}</span>
                </button>
              ))}
            </div>
          ) : null}
          {policyRow(current, true)}
        </>
      );
      if (activeTask?.kind === "notify") footer = notifyConfirm;
    }

    return (
      <Modal title={title} isOpen closeOnEscape size="sheet" onClose={onClose} headerSlot={headerSlot} bodyClassName="sp-detail-shell">
        <div className="sp-detail-scroll">
          {header}
          {contactStrip}
          {note}
          {content}
        </div>
        {footer ? <div className="sp-detail-footer">{footer}</div> : null}
      </Modal>
    );
  }

  // ---------- Diseño D: compacto, una columna ----------
  let content: React.ReactNode;
  let footer: React.ReactNode = hasMainButtons ? mainButtons : null;
  if (activeTask?.kind === "message") {
    content = (
      <>
        <p className="sp-detail-panel-title">{wizard.title}</p>
        {wizard.body}
      </>
    );
    footer = wizard.footer;
  } else {
    content = (
      <>
        {header}
        {contactStrip}
        {banners}
        {note}
        <div className="flex flex-col gap-2.5">{notices.map((notice) => policyRow(notice, true))}</div>
      </>
    );
    if (activeTask?.kind === "notify") footer = notifyConfirm;
  }

  return (
    <Modal title={title} isOpen closeOnEscape onClose={onClose} headerSlot={headerSlot} bodyClassName="sp-detail-shell">
      <div className="sp-detail-scroll">{content}</div>
      {footer ? <div className="sp-detail-footer">{footer}</div> : null}
    </Modal>
  );
}

function DetailHeader({ name, notices, first }: { name: string; notices: Notice[]; first: Notice }) {
  const minDays = Math.min(...notices.map((notice) => getDaysUntilDue(notice.due_date)));
  return (
    <div className="min-w-0">
      <h3 className="m-0 truncate text-xl font-bold text-slate-900">{name}</h3>
      <p className="m-0 mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <DueChip days={minDays} status={first.status} />
        {notices.length > 1 ? (
          <span className="inline-flex items-center gap-1 text-xs text-slate-600">
            <Layers size={12} /> {notices.length} pólizas con vencimientos juntos
          </span>
        ) : (
          <span className="text-xs text-slate-600">Vence el {formatDate(first.due_date)}</span>
        )}
      </p>
    </div>
  );
}

// Teléfono y correo en una sola franja, cada uno con su botón de copiar.
function ContactStrip({ contact }: { contact: NoticeContact }) {
  return (
    <div className="sp-contact-strip">
      {contact.phone ? (
        <span className="sp-contact-chip">
          <Phone size={15} className="shrink-0 text-slate-500" aria-hidden="true" />
          <span className="text-[15px] font-bold tabular-nums text-slate-900">{contact.phone}</span>
          <CopyContactButton value={contact.phone} label="Copiar teléfono" size="md" />
        </span>
      ) : null}
      {contact.email ? (
        <span className="sp-contact-chip min-w-0">
          <Mail size={15} className="shrink-0 text-slate-500" aria-hidden="true" />
          <span className="min-w-0 truncate text-[13.5px] font-semibold text-slate-800" title={contact.email}>
            {contact.email}
          </span>
          <CopyContactButton value={contact.email} label="Copiar correo" size="md" />
        </span>
      ) : null}
    </div>
  );
}

// Una póliza en pocas líneas: compañía y estado, el número con copiar y
// "Renovó" al lado, los datos clave en una línea y sus acciones a la derecha.
function PolicyRow({
  notice,
  noteApi,
  now,
  busy,
  activeKind,
  onTask,
  onViewPolicy,
  children
}: {
  notice: Notice;
  noteApi: NoticeNoteApi;
  now: number;
  busy: boolean;
  activeKind: DetailTask["kind"] | null;
  onTask: (kind: RowTaskKind) => void;
  onViewPolicy: () => void;
  children?: React.ReactNode;
}) {
  const policy = notice.policies;
  const company = policy?.insurance_companies;
  const previousLabel = previousNumbersLabel(policy);
  const currentUserId = noteApi.currentUserId || null;
  const notifiedLine =
    notice.status === "pagado" ? describeNoticeHandlingLine({ ...notice, status: "avisado" }, currentUserId, now) : null;
  // "Marcar avisado" es uno solo para todas las pólizas (barra de abajo).
  const actions = noticeActionsFor(notice.status).filter(({ kind }) => kind !== "notify");
  const meta = [
    `Vence ${formatDate(notice.due_date)}`,
    policy?.vehicle_plate ? `Patente ${policy.vehicle_plate}` : null,
    notice.status === "pagado" && notice.paid_interval_months
      ? `Pagó ${intervalLabel(notice.paid_interval_months)}`
      : null
  ].filter(Boolean);

  return (
    <article className={`sp-policy-row${activeKind ? " is-active" : ""}`}>
      <div className="sp-policy-row-top">
        <div className="min-w-0 flex-1">
          <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
            <span className="truncate font-semibold text-slate-700">{company?.name ?? "Sin compañía"}</span>
            <span aria-hidden="true">·</span>
            <span>{policy?.branch ?? "Rama"}</span>
            <span className={noticeStatusPill(notice.status)}>
              {notice.status === "avisar" ? "Por avisar" : notice.status === "avisado" ? "Avisado" : "Pagado"}
            </span>
          </p>
          {policy?.policy_number ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span className="text-lg font-bold tabular-nums text-slate-900">#{policy.policy_number}</span>
              <CopyContactButton value={policy.policy_number} label={`Copiar número de póliza ${policy.policy_number}`} size="md" />
              <button
                type="button"
                className={`sp-renew-policy is-compact${activeKind === "renew" ? " is-active" : ""}`}
                onClick={() => onTask("renew")}
                aria-label={`Renovó la póliza ${policy.policy_number}`}
              >
                <RefreshCw size={14} aria-hidden="true" />
                Renovó
              </button>
            </div>
          ) : (
            <p className="m-0 mt-1.5 text-sm font-semibold text-slate-500">Sin número de póliza</p>
          )}
          <p className="m-0 mt-1 text-[12.5px] text-slate-600">{meta.join(" · ")}</p>
          {previousLabel ? <p className="m-0 mt-0.5 truncate text-[11px] text-slate-500">{previousLabel}</p> : null}
          {notifiedLine ? <p className="m-0 mt-1 text-xs font-medium text-blue-700">{notifiedLine.text}</p> : null}
          <NoticeHandledLine notice={notice} currentUserId={currentUserId} now={now} className="m-0 mt-1" />
        </div>
        {actions.length > 0 ? (
          <div className="sp-policy-row-actions">
            {actions.map(({ kind, label }) => (
              <button
                key={kind}
                type="button"
                className={`sp-row-action is-${kind}${activeKind === kind ? " is-active" : ""}`}
                onClick={() => onTask(kind === "pay" ? "pay" : "revert")}
                disabled={busy}
              >
                {kind === "pay" ? <CheckCircle size={14} /> : <RotateCcw size={14} />}
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {children}
      <div className="sp-policy-row-foot">
        <button type="button" className="sp-policy-row-link" onClick={onViewPolicy}>
          <FileText size={12} />
          Ver póliza
        </button>
        <div className="min-w-0 flex-1">
          <NoticeNotes notice={notice} noteApi={noteApi} />
        </div>
      </div>
    </article>
  );
}

// Tarjeta de una tarea dentro del detalle, con sus botones a la derecha.
function TaskCard({
  title,
  children,
  actions,
  onSubmit
}: {
  title: string;
  children: React.ReactNode;
  actions: React.ReactNode;
  onSubmit?: (event: React.FormEvent) => void;
}) {
  return (
    <form className="sp-task-card" onSubmit={onSubmit ?? ((event) => event.preventDefault())} noValidate>
      <p className="sp-task-card-title">{title}</p>
      {children}
      <div className="sp-task-card-actions">{actions}</div>
    </form>
  );
}

const PAY_MONTHS = [1, 2, 3, 6, 12];

function PayTaskCard({
  notice,
  isPaying,
  onCancel,
  onConfirm
}: {
  notice: Notice;
  isPaying: boolean;
  onCancel: () => void;
  onConfirm: (months: number) => Promise<void>;
}) {
  const [months, setMonths] = useState<number>(notice.paid_interval_months ?? 1);
  const [error, setError] = useState<string | null>(null);
  return (
    <TaskCard
      title={`Registrar pago · N° ${notice.policies?.policy_number ?? "s/n"}`}
      onSubmit={async (event) => {
        event.preventDefault();
        setError(null);
        try {
          await onConfirm(months);
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "No se pudo registrar el pago.");
        }
      }}
      actions={
        <>
          <button type="button" className="sp-secondary-action" onClick={onCancel} disabled={isPaying}>
            Cancelar
          </button>
          <button type="submit" className="sp-primary-action" disabled={isPaying}>
            {isPaying ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
            {isPaying ? "Registrando..." : "Confirmar pago"}
          </button>
        </>
      }
    >
      <p className="m-0 text-[12.5px] text-slate-600">¿Cuántos meses pagó?</p>
      <div className="sp-month-chips" role="radiogroup" aria-label="Meses pagados">
        {PAY_MONTHS.map((value) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={months === value}
            className={`sp-month-chip${months === value ? " is-selected" : ""}`}
            onClick={() => setMonths(value)}
            disabled={isPaying}
          >
            {capitalizeFirst(intervalLabel(value))}
          </button>
        ))}
      </div>
      <p className="m-0 text-[11.5px] text-slate-500">
        Próximo aviso en {months} {months === 1 ? "mes" : "meses"}.
      </p>
      {error ? (
        <p className="m-0 text-[12.5px] font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </TaskCard>
  );
}

function RenewTaskCard({
  currentNumber,
  onCancel,
  onRenew
}: {
  currentNumber: string;
  onCancel: () => void;
  onRenew: (policyNumber: string) => Promise<void>;
}) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isPending, setIsPending] = useState(false);
  return (
    <TaskCard
      title="Renovó póliza"
      onSubmit={async (event) => {
        event.preventDefault();
        if (isPending) return;
        const next = value.trim();
        if (!next) return setError("Ingresá el nuevo número de póliza.");
        if (next === currentNumber) return setError("El nuevo número es igual al actual.");
        setError(null);
        setIsPending(true);
        try {
          await onRenew(next);
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "No se pudo registrar la renovación.");
          setIsPending(false);
        }
      }}
      actions={
        <>
          <button type="button" className="sp-secondary-action" onClick={onCancel} disabled={isPending}>
            Cancelar
          </button>
          <button type="submit" className="sp-primary-action" disabled={isPending}>
            {isPending ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
            Guardar número
          </button>
        </>
      }
    >
      <p className="m-0 text-[12.5px] leading-snug text-slate-600">
        El #{currentNumber} queda como número anterior y se puede seguir buscando por él.
      </p>
      <input
        autoFocus
        className="sp-task-input"
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setError(null);
        }}
        maxLength={120}
        placeholder="Nuevo número de póliza"
        aria-label="Nuevo número de póliza"
        aria-invalid={error ? true : undefined}
        disabled={isPending}
      />
      {error ? (
        <p className="m-0 text-[12.5px] font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}
    </TaskCard>
  );
}

function RevertTaskCard({
  notice,
  isBusy,
  onCancel,
  onConfirm
}: {
  notice: Notice;
  isBusy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const paid = notice.status === "pagado";
  return (
    <TaskCard
      title={paid ? "Revertir pago" : "Volver a «Avisar»"}
      actions={
        <>
          <button type="button" className="sp-secondary-action" onClick={onCancel} disabled={isBusy}>
            Cancelar
          </button>
          <button type="button" className="sp-warning-action" onClick={onConfirm} disabled={isBusy}>
            <RotateCcw size={14} />
            {paid ? "Revertir pago" : "Volver atrás"}
          </button>
        </>
      }
    >
      <p className="m-0 text-[12.5px] leading-snug text-slate-600">
        {paid
          ? `La póliza N° ${notice.policies?.policy_number ?? "s/n"} vuelve a "Avisados".`
          : `La póliza N° ${notice.policies?.policy_number ?? "s/n"} queda de nuevo pendiente de contactar.`}
      </p>
    </TaskCard>
  );
}

function NotifySummary({ pending, clientName }: { pending: Notice[]; clientName: string }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="m-0 text-[13px] text-slate-700">
        {pending.length > 1 ? `Quedan como avisados los ${pending.length} vencimientos de ` : "Queda como avisado el vencimiento de "}
        <strong className="text-slate-900">{clientName}</strong>.
      </p>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {pending.map((notice) => (
          <li key={notice.id} className="sp-notify-summary-row">
            <span className="truncate font-semibold text-slate-800">N° {notice.policies?.policy_number ?? "s/n"}</span>
            <span className="truncate text-slate-600">{notice.policies?.insurance_companies?.name ?? ""}</span>
            <span className="shrink-0 text-slate-600">Vence {formatDate(notice.due_date)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Confirmación de "Marcar avisado" en la misma barra de abajo: la pregunta a la
// izquierda y los botones a la derecha.
function NotifyConfirmBar({
  clientName,
  pending,
  isBusy,
  onCancel,
  onConfirm
}: {
  clientName: string;
  pending: Notice[];
  isBusy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <>
      <p className="sp-detail-footer-question">
        {pending.length > 1
          ? `¿Marcar avisados los ${pending.length} vencimientos de ${clientName}?`
          : `¿Marcar avisado a ${clientName}?`}
      </p>
      <button type="button" className="sp-secondary-action" onClick={onCancel} disabled={isBusy}>
        Cancelar
      </button>
      <button type="button" className="sp-primary-action" onClick={onConfirm} disabled={isBusy}>
        {isBusy ? <Loader2 size={14} className="animate-spin" /> : <Bell size={14} />}
        Confirmar
      </button>
    </>
  );
}

// Panel del diseño E sin tarea abierta: qué falta y la vista previa del mensaje.
function IdlePanel({
  notices,
  senderName,
  pendingCount,
  canMessage
}: {
  notices: Notice[];
  senderName: string;
  pendingCount: number;
  canMessage: boolean;
}) {
  if (!canMessage) {
    return (
      <p className="m-0 flex items-center gap-2 text-[13px] text-emerald-700">
        <CheckCircle size={15} /> Todo pagado. No queda nada por avisar.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[12.5px] leading-snug text-slate-600">
        {pendingCount > 0
          ? `${pendingCount === 1 ? "Falta avisar 1 vencimiento" : `Faltan avisar ${pendingCount} vencimientos`}. Generá el mensaje, mandalo y marcalo como avisado.`
          : "Ya está avisado. Si hace falta, podés volver a generar el mensaje."}
      </p>
      <div className="sp-detail-preview">
        <WhatsAppPreview message={buildNoticeReminderMessage(notices, senderName)} />
      </div>
    </div>
  );
}

// ---------- Mensaje con link de pago, paso a paso ----------

type WizardStage = "ask" | "links" | "done";

/**
 * Mensaje para el asegurado como pasos dentro del mismo detalle: primero si va
 * con link de pago (solo La Perseverancia), después un link por póliza con
 * "Siguiente" y al final el mensaje listo para copiar. Devuelve cuerpo y botones
 * por separado para que cada diseño los ubique; los botones van a la derecha.
 */
function useMessageWizard({
  notices,
  senderName,
  common,
  enabled,
  onExit,
  onNotify
}: {
  notices: Notice[];
  senderName: string;
  common: ApiCommonOptions;
  enabled: boolean;
  onExit: () => void;
  onNotify: (() => void) | null;
}) {
  const policies = perseveranciaPoliciesOf(notices);
  const canLink = policies.length > 0;
  const [stage, setStage] = useState<WizardStage>(canLink ? "ask" : "done");
  const [withLinks, setWithLinks] = useState(false);
  const [index, setIndex] = useState(0);
  const [links, setLinks] = useState<Record<string, string>>({});
  const [failedById, setFailedById] = useState<Record<string, boolean>>({});
  const api = usePaymentLinksApi();
  // Se consultan todas las pólizas apenas se elige "con link": la segunda ya
  // está lista cuando se llega a su paso. Misma clave que cada selector.
  const queries = useQueries({
    queries: enabled && withLinks ? policies.map((policy) => paymentOptionsQuery(policy.id, common, api)) : []
  });

  const [prevEnabled, setPrevEnabled] = useState(enabled);
  if (prevEnabled !== enabled) {
    // Cerrar el mensaje descarta los links generados, como antes.
    setPrevEnabled(enabled);
    if (!enabled) {
      setStage(canLink ? "ask" : "done");
      setWithLinks(false);
      setIndex(0);
      setLinks({});
      setFailedById({});
    }
  }

  const message = buildNoticeReminderMessage(notices, senderName, withLinks ? links : undefined);
  const lookupFailed = queries.some((query) => query.isError && paymentLinkErrorKind(query.error) !== "unsupported");
  const failed =
    withLinks && (lookupFailed || policies.some((policy) => failedById[policy.id] && !links[policy.id]));

  const setLink = (policyId: string, url: string | null) =>
    setLinks((current) => {
      const next = { ...current };
      if (url) next[policyId] = url;
      else delete next[policyId];
      return next;
    });
  const setFailed = (policyId: string, value: boolean) =>
    setFailedById((current) => (current[policyId] === value ? current : { ...current, [policyId]: value }));

  const choose = (value: boolean) => {
    setWithLinks(value);
    setIndex(0);
    setStage(value ? "links" : "done");
  };
  const back = () => {
    if (stage === "done" && withLinks) {
      setIndex(policies.length - 1);
      setStage("links");
    } else if (stage === "links" && index > 0) {
      setIndex(index - 1);
    } else if (stage !== "ask" && canLink) {
      setStage("ask");
    } else {
      onExit();
    }
  };
  const next = () => {
    if (index < policies.length - 1) setIndex(index + 1);
    else setStage("done");
  };

  const current = policies[index];
  const title = "Mensaje para el asegurado";

  const steps =
    withLinks && stage !== "ask" ? (
      <ol className="sp-wizard-steps" aria-label="Links de pago">
        {policies.map((policy, position) => {
          const state =
            stage === "links" && position === index ? "is-current" : links[policy.id] ? "is-done" : "is-pending";
          return (
            <li key={policy.id} className={`sp-wizard-step ${state}`}>
              <span className="sp-wizard-step-number">{links[policy.id] ? "✓" : position + 1}</span>
              <span className="truncate">N° {policy.policy_number}</span>
            </li>
          );
        })}
        <li className={`sp-wizard-step ${stage === "done" ? "is-current" : "is-pending"}`}>
          <span className="sp-wizard-step-number">
            <MessageSquareText size={11} />
          </span>
          Mensaje
        </li>
      </ol>
    ) : null;

  const body = (
    <div className="flex flex-col gap-3">
      {steps}
      {stage === "ask" ? (
        <div className="sp-message-choice" role="group" aria-label="¿Incluir link de pago?">
          <p className="m-0 text-[13px] font-semibold text-slate-800">¿Incluir link de pago?</p>
          <p className="m-0 text-xs leading-relaxed text-slate-600">
            {policies.length > 1
              ? `Se arma un link de Mercado Pago por cada póliza de La Perseverancia (${policies.length}), de a una.`
              : "La Perseverancia permite generar el link de Mercado Pago y sumarlo al mensaje."}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" className="sp-message-choice-option" onClick={() => choose(false)}>
              <Unlink size={14} />
              No, sin link
            </button>
            <button type="button" className="sp-message-choice-option is-primary" onClick={() => choose(true)}>
              <Link2 size={14} />
              Sí, con link de pago
            </button>
          </div>
        </div>
      ) : null}
      {/* Los selectores quedan montados (ocultos) para no perder un link que se
          está generando al pasar a la póliza siguiente. */}
      {withLinks
        ? policies.map((policy, position) => (
            <div key={policy.id} hidden={!(stage === "links" && position === index)}>
              <PaymentLinkPicker
                policy={policy}
                common={common}
                link={links[policy.id] ?? null}
                onLinkChange={setLink}
                onFailureChange={setFailed}
              />
            </div>
          ))
        : null}
      {stage === "done" ? (
        <div className="sp-message-ready">
          <p className="m-0 text-[13px] font-semibold text-slate-800">
            {failed ? "Mensaje listo, con algún link pendiente" : "Mensaje listo para mandar"}
          </p>
          {withLinks ? (
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {policies.map((policy) => (
                <li key={policy.id} className="flex items-center gap-1.5 text-[12px] text-slate-600">
                  {links[policy.id] ? (
                    <Link2 size={12} className="text-emerald-600" />
                  ) : (
                    <Unlink size={12} className="text-slate-400" />
                  )}
                  N° {policy.policy_number}: {links[policy.id] ? "con link de pago" : "sin link (queda para completar)"}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-[12px] text-slate-600">Sin link de pago.</p>
          )}
          <MessagePreviewToggle message={message} />
        </div>
      ) : null}
    </div>
  );

  const nextLabel =
    current && links[current.id]
      ? index < policies.length - 1
        ? "Siguiente póliza"
        : "Ver mensaje"
      : index < policies.length - 1
        ? "Siguiente sin link"
        : "Ver mensaje sin link";

  const footer = (
    <>
      <button type="button" className="sp-secondary-action" onClick={back}>
        <ArrowLeft size={14} />
        {stage === "ask" || (!canLink && stage === "done") ? "Volver al detalle" : "Atrás"}
      </button>
      {stage === "links" ? (
        <button
          type="button"
          className={current && links[current.id] ? "sp-primary-action" : "sp-secondary-action"}
          onClick={next}
        >
          {nextLabel}
          <ArrowRight size={14} />
        </button>
      ) : null}
      {stage === "done" ? (
        <>
          {onNotify ? (
            <button type="button" className="sp-secondary-action" onClick={onNotify}>
              <Bell size={14} />
              Marcar avisado
            </button>
          ) : null}
          <CopyMessageButton
            message={message}
            label={failed ? "Copiar mensaje igualmente" : "Copiar mensaje"}
            className="is-primary"
          />
        </>
      ) : null}
    </>
  );

  return { title, body, footer };
}
