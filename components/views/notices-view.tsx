"use client";

import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Bell,
  Check,
  CheckCircle,
  FileText,
  Layers,
  Loader2,
  RotateCcw,
  Search,
  X
} from "lucide-react";
import { useMemo, useState } from "react";
import { intervalLabel, type ApiCommonOptions, type InsuranceCompany, type Notice } from "@/lib/api";
import { readView, writeView } from "@/lib/browser";
import { capitalizeFirst, formatDate, formatDateTime, getDaysUntilDue } from "@/lib/format";
import {
  canArchiveNotice,
  clusterNoticesByClient,
  describeNoticeAlreadyHandled,
  EMPTY_NOTICE_FILTERS,
  describeNoticeHandlingLine,
  isNoticeArchived,
  isNoticeOnBoard,
  matchesNoticeFilters,
  noticeActionsFor,
  noticeDialogKey,
  noticeContactOf,
  noticeStatusPill,
  pendingNotices,
  recentHandlingByOther,
  resolveNoticeDrop,
  type NoticeActionKind,
  type NoticeFilters,
  type NoticeHandling,
  type NoticeStatus,
  type NoticeView
} from "@/lib/notices";
import { previousNumbersLabel } from "@/lib/policy-numbers";
import { useRecentHandlingClock } from "@/lib/use-recent-handling-clock";
import { BRANCHES, type NoticeNoteApi } from "@/lib/shell-types";
import {
  ClientNote,
  ContactBlock,
  DueChip,
  NOTICE_COLUMNS,
  NoticeHandledLine,
  NoticeNotes,
  RecentHandlingBanner
} from "@/components/notices/shared";
import { DraggableNotice, NoticeBoardDnd, NoticeDropColumn } from "@/components/notices/notice-dnd";
import { PolicyNumberTools, RenewPolicyInline } from "@/components/notices/policy-renew";
import {
  GenerateMessageButton,
  GeneratedMessagePanel,
  initialMessageMode,
  type MessageMode
} from "@/components/notices/notice-message-composer";
import { DatePicker } from "@/components/ui/date-picker";
import { ConfirmDialog, Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, LoadingState } from "@/components/ui/states";
import { ViewToggle } from "@/components/ui/view-toggle";

export function NoticesView({
  notices,
  companies,
  isLoading,
  markingNoticeId,
  payingNoticeId,
  revertingNoticeId,
  archivingNoticeId,
  error,
  noteApi,
  common,
  onNotified,
  onNotifiedAsync,
  onRevert,
  onArchive,
  onUnarchive,
  onPay,
  onViewPolicy,
  onRenewPolicy
}: {
  notices: Notice[];
  companies: InsuranceCompany[];
  isLoading: boolean;
  markingNoticeId: string | null;
  payingNoticeId: string | null;
  revertingNoticeId: string | null;
  /** Aviso que se está archivando o desarchivando. */
  archivingNoticeId: string | null;
  error: string | null;
  noteApi: NoticeNoteApi;
  /** Sesión y organización para consultar los links de pago de La Perseverancia. */
  common: ApiCommonOptions;
  onNotified: (id: string) => void;
  /** Same as onNotified but resolves when the server answers (rejects on error). */
  onNotifiedAsync: (id: string) => Promise<unknown>;
  onRevert: (id: string) => void;
  onArchive: (id: string) => void;
  onUnarchive: (id: string) => void;
  onPay: (id: string, months: number) => Promise<unknown>;
  onViewPolicy: (notice: Notice) => void;
  onRenewPolicy: (policyId: string, policyNumber: string) => Promise<unknown>;
}) {
  const [filters, setFilters] = useState<NoticeFilters>(EMPTY_NOTICE_FILTERS);
  const [view, setView] = useState<NoticeView>(() => readView("sp-notices-view", "kanban"));
  const [payNoticeTarget, setPayNoticeTarget] = useState<Notice | null>(null);
  // El detalle recibe el grupo completo: con varias pólizas se muestran juntas.
  const [detailNotices, setDetailNotices] = useState<Notice[] | null>(null);
  // Confirmaciones: marcar avisado (1 o N del mismo asegurado) y revertir estado.
  const [notifyTarget, setNotifyTarget] = useState<Notice[] | null>(null);
  const [revertTarget, setRevertTarget] = useState<Notice | null>(null);
  // Archivar un impago siempre pasa por una confirmación.
  const [archiveTarget, setArchiveTarget] = useState<Notice | null>(null);
  // Vista "Archivados": todos los impagos archivados, con quién y cuándo.
  const [showArchived, setShowArchived] = useState(false);

  // Los modales de confirmación guardan el aviso con el que se abrieron, pero
  // deciden con la versión viva de la lista: el tiempo real sigue activo con un
  // modal abierto, y quien está por contactar a un cliente tiene que ver si otra
  // persona ya lo avisó o lo cobró.
  const noticesById = useMemo(() => new Map(notices.map((notice) => [notice.id, notice])), [notices]);
  const freshOf = (stale: Notice) => noticesById.get(stale.id) ?? null;
  // Se confirma un pago: mientras tanto el aviso pasa a "pagado" y no hay que
  // mostrar el cartel de "ya fue pagado" por el propio pago.
  const [submittingPayId, setSubmittingPayId] = useState<string | null>(null);
  // Payment dialog opened by dropping an "avisar" card on "pagado": confirming
  // marks it as notified first and then registers the payment.
  const [payNotifyFirstId, setPayNotifyFirstId] = useState<string | null>(null);
  // A drop that cannot start a flow because the notice changed in the meantime.
  const [dropMessage, setDropMessage] = useState<string | null>(null);
  const closePay = () => {
    setPayNoticeTarget(null);
    setPayNotifyFirstId(null);
  };

  // Reloj del cartel "lo avisó recién": solo corre mientras haya alguno vigente.
  const currentUserId = noteApi.currentUserId || null;
  const now = useRecentHandlingClock(notices, currentUserId);

  const requestNotify = (notice: Notice) => setNotifyTarget([notice]);
  const openDetail = (notice: Notice) => setDetailNotices([notice]);

  // El detalle se refresca contra las props: las notas y los cambios de estado de
  // otras personas aparecen sin cerrar y reabrir. Un aviso que ya no está se saca.
  const liveDetailNotices = detailNotices
    ? detailNotices.flatMap((stale) => {
        const fresh = freshOf(stale);
        return fresh ? [fresh] : [];
      })
    : [];
  const freshDetailNotices = liveDetailNotices.length > 0 ? liveDetailNotices : null;

  const payFresh = payNoticeTarget ? freshOf(payNoticeTarget) : null;
  const payNotifiesFirst = Boolean(
    payNoticeTarget && payNotifyFirstId === payNoticeTarget.id && (payFresh ?? payNoticeTarget).status === "avisar"
  );
  const payHandledMessage = payNoticeTarget && submittingPayId !== payNoticeTarget.id
    ? payFresh
      ? payFresh.status === "pagado"
        ? describeNoticeAlreadyHandled(payFresh, noteApi.currentUserId)
        : null
      : GONE_NOTICE_MESSAGE
    : null;

  const notifyEntries = notifyTarget?.map((stale) => ({ stale, fresh: freshOf(stale) })) ?? [];
  const notifyPending = notifyEntries.flatMap(({ fresh }) => (fresh?.status === "avisar" ? [fresh] : []));
  const notifyHandled = notifyEntries.flatMap(({ stale, fresh }) => {
    if (fresh?.status === "avisar") return [];
    const message = fresh ? describeNoticeAlreadyHandled(fresh, noteApi.currentUserId) : GONE_NOTICE_MESSAGE;
    const label = notifyEntries.length > 1 ? `${stale.policies?.policy_number ?? "Aviso"}: ` : "";
    return message ? [`${label}${message}`] : [];
  });

  const archiveFresh = archiveTarget ? freshOf(archiveTarget) : null;
  const archiveHandledMessage = archiveTarget
    ? !archiveFresh
      ? GONE_NOTICE_MESSAGE
      : isNoticeArchived(archiveFresh)
        ? "Este aviso ya está archivado: otra persona lo archivó antes."
        : archiveFresh.status === "pagado"
          ? "Este aviso ya fue pagado, así que no hace falta archivarlo."
          : null
    : null;

  const revertFresh = revertTarget ? freshOf(revertTarget) : null;
  const revertHandledMessage = revertTarget
    ? !revertFresh
      ? GONE_NOTICE_MESSAGE
      : revertFresh.status === "avisar"
        ? "Este aviso ya estaba en «Avisar»: otra persona lo revirtió antes."
        : null
    : null;

  // A drop only starts the existing flow for the transition. It decides on the
  // notice as the cache has it right now, and nothing moves until the server
  // confirms the action.
  const handleDrop = (dragged: Notice[], from: NoticeStatus, to: NoticeStatus) => {
    const live = dragged.map(freshOf);
    if (live.some((notice) => !notice)) {
      setDropMessage(GONE_NOTICE_MESSAGE);
      return;
    }
    const current = live as Notice[];
    const changed = current.find((notice) => notice.status !== from);
    if (changed) {
      setDropMessage(
        describeNoticeAlreadyHandled(changed, noteApi.currentUserId) ??
          "Este aviso cambió de estado mientras lo arrastrabas. Revisá la columna y probá de nuevo."
      );
      return;
    }
    const result = resolveNoticeDrop(from, to, current.length);
    const first = current[0];
    if (!result.valid || !first) return;
    switch (result.flow) {
      case "notify":
      case "notify-all":
        setNotifyTarget(current);
        break;
      case "revert":
      case "revert-payment":
        setRevertTarget(first);
        break;
      case "pay":
        setPayNotifyFirstId(null);
        setPayNoticeTarget(first);
        break;
      case "notify-then-pay":
        setPayNotifyFirstId(first.id);
        setPayNoticeTarget(first);
        break;
      case "open-detail":
        setDetailNotices(current);
        break;
    }
  };

  const branches = useMemo(() => {
    const fromData = notices.map((notice) => notice.policies?.branch).filter(Boolean) as string[];
    return Array.from(new Set([...BRANCHES, ...fromData]));
  }, [notices]);

  const filtered = useMemo(
    () => notices.filter((notice) => isNoticeOnBoard(notice, filters) && matchesNoticeFilters(notice, filters)),
    [notices, filters]
  );
  const archivedShown = useMemo(() => filtered.filter(isNoticeArchived).length, [filtered]);
  const archivedTotal = useMemo(() => notices.filter(isNoticeArchived).length, [notices]);
  const archivedList = useMemo(
    () =>
      notices
        .filter((notice) => isNoticeArchived(notice) && matchesNoticeFilters(notice, filters))
        .sort((a, b) => (b.archived_at ?? "").localeCompare(a.archived_at ?? "")),
    [notices, filters]
  );

  const grouped = useMemo(
    () => ({
      avisar: filtered.filter((notice) => notice.status === "avisar"),
      avisado: filtered.filter((notice) => notice.status === "avisado"),
      pagado: filtered.filter((notice) => notice.status === "pagado")
    }),
    [filtered]
  );

  // Vencimientos del mismo asegurado a ≤5 días entre sí: una sola tarjeta agrupada.
  const clustered = useMemo(
    () => ({
      avisar: clusterNoticesByClient(grouped.avisar),
      avisado: clusterNoticesByClient(grouped.avisado),
      pagado: clusterNoticesByClient(grouped.pagado)
    }),
    [grouped]
  );

  return (
    <div className="sp-page flush">
      <FiltersPanel
        companies={companies}
        branches={branches}
        filters={filters}
        onChange={setFilters}
      />

      <div className="sp-board-toolbar">
        {showArchived ? (
          <div className="flex items-center gap-3">
            {/* Mismo estilo que "Volver a asegurados" en el detalle del asegurado */}
            <button
              type="button"
              onClick={() => setShowArchived(false)}
              className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-[color:var(--org-primary)] transition-colors hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)]"
            >
              <ArrowLeft size={16} />
              Volver a avisos
            </button>
            <span className="text-xs font-medium text-slate-500">
              {isLoading ? "Cargando..." : `${archivedList.length} archivado${archivedList.length === 1 ? "" : "s"}`}
            </span>
          </div>
        ) : (
          <>
            <span>
              {isLoading
                ? "Cargando..."
                : `${filtered.length} avisos${archivedShown > 0 ? ` · ${archivedShown} archivado${archivedShown > 1 ? "s" : ""}` : ""}`}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)]"
                onClick={() => setShowArchived(true)}
              >
                <Archive size={13} />
                {`Archivados${archivedTotal > 0 ? ` (${archivedTotal})` : ""}`}
              </button>
              <ViewToggle
                leftLabel="Kanban"
                rightLabel="Lista"
                value={view}
                leftValue="kanban"
                rightValue="list"
                onChange={(next) => {
                  setView(next);
                  writeView("sp-notices-view", next);
                }}
              />
            </div>
          </>
        )}
      </div>

      <div className="sp-board-area">
        {error ? <ErrorState text={error} /> : null}
        {isLoading ? <LoadingState text="Cargando avisos" /> : null}
        {!isLoading && showArchived ? (
          <ArchivedNoticesPanel
            notices={archivedList}
            currentUserId={currentUserId}
            archivingNoticeId={archivingNoticeId}
            onUnarchive={onUnarchive}
            onOpenDetail={openDetail}
          />
        ) : null}
        {!isLoading && !showArchived && view === "kanban" ? (
          <NoticeBoardDnd
            onDrop={handleDrop}
            renderOverlay={(dragged) =>
              dragged.length === 1 && dragged[0] ? (
                <NoticeCard
                  notice={dragged[0]}
                  isMarkingNotified={false}
                  isPaying={false}
                  isReverting={false}
                  isArchiving={false}
                  onRequestArchive={noop}
                  onUnarchive={noop}
                  currentUserId={currentUserId}
                  now={now}
                  onRequestNotify={noop}
                  onRequestRevert={noop}
                  onRequestPay={noop}
                  onOpenDetail={noop}
                />
              ) : (
                <NoticeGroupCard
                  notices={dragged}
                  markingNoticeId={null}
                  payingNoticeId={null}
                  revertingNoticeId={null}
                  currentUserId={currentUserId}
                  now={now}
                  onRequestNotifyAll={noop}
                  onRequestRevert={noop}
                  onRequestPay={noop}
                  onOpenDetail={noop}
                />
              )
            }
          >
          <div className="sp-kanban">
            {NOTICE_COLUMNS.map((column) => (
              <NoticeDropColumn
                key={column.key}
                status={column.key}
                className="sp-kanban-column border-t-[3px]"
                style={{ borderTopColor: column.dot }}
              >
                <header>
                  <div className="min-w-0">
                    <i className="shrink-0" style={{ backgroundColor: column.dot }} />
                    <h3 className="shrink-0">{column.label}</h3>
                    <em className="ml-1 hidden truncate text-[11px] font-normal not-italic text-slate-400 min-[1100px]:inline">
                      {column.hint}
                    </em>
                  </div>
                  <span
                    className="shrink-0"
                    style={{
                      backgroundColor: `color-mix(in srgb, ${column.dot} 16%, transparent)`,
                      color: column.dot
                    }}
                  >
                    {grouped[column.key].length}
                  </span>
                </header>
                <div className="sp-kanban-scroll">
                  {clustered[column.key].length === 0 ? (
                    <EmptyState title="Sin avisos" compact />
                  ) : (
                    clustered[column.key].map((cluster) => (
                      <DraggableNotice
                        key={cluster.map((notice) => notice.id).join("|")}
                        notices={cluster}
                        from={column.key}
                        disabled={cluster.some(
                          (notice) =>
                            markingNoticeId === notice.id ||
                            payingNoticeId === notice.id ||
                            revertingNoticeId === notice.id
                        )}
                      >
                      {cluster.length === 1 && cluster[0] ? (
                        <NoticeCard
                          notice={cluster[0]}
                          isMarkingNotified={markingNoticeId === cluster[0].id}
                          isPaying={payingNoticeId === cluster[0].id}
                          isReverting={revertingNoticeId === cluster[0].id}
                          isArchiving={archivingNoticeId === cluster[0].id}
                          onRequestArchive={setArchiveTarget}
                          onUnarchive={onUnarchive}
                          currentUserId={currentUserId}
                          now={now}
                          onRequestNotify={requestNotify}
                          onRequestRevert={setRevertTarget}
                          onRequestPay={setPayNoticeTarget}
                          onOpenDetail={openDetail}
                        />
                      ) : (
                        <NoticeGroupCard
                          notices={cluster}
                          markingNoticeId={markingNoticeId}
                          payingNoticeId={payingNoticeId}
                          revertingNoticeId={revertingNoticeId}
                          currentUserId={currentUserId}
                          now={now}
                          onRequestNotifyAll={setNotifyTarget}
                          onRequestRevert={setRevertTarget}
                          onRequestPay={setPayNoticeTarget}
                          onOpenDetail={setDetailNotices}
                        />
                      )}
                      </DraggableNotice>
                    ))
                  )}
                </div>
              </NoticeDropColumn>
            ))}
          </div>
          </NoticeBoardDnd>
        ) : null}
        {!isLoading && !showArchived && view === "list" ? (
          <div className="sp-list-panel">
            {filtered.length === 0 ? (
              <EmptyState title="No hay avisos para mostrar" text="Probá limpiar filtros o revisar otro rango de vencimientos." />
            ) : (
              <>
                <div className="sp-list-header notice">
                  <span>Cliente y póliza</span>
                  <span>Rama</span>
                  <span>Vencimiento</span>
                  <span>Acciones</span>
                </div>
                {filtered.map((notice) => (
                  <NoticeListRow
                    key={notice.id}
                    notice={notice}
                    isMarkingNotified={markingNoticeId === notice.id}
                    isPaying={payingNoticeId === notice.id}
                    isReverting={revertingNoticeId === notice.id}
                    isArchiving={archivingNoticeId === notice.id}
                    onRequestNotify={requestNotify}
                    onRequestRevert={setRevertTarget}
                    onRequestPay={setPayNoticeTarget}
                    onRequestArchive={setArchiveTarget}
                    onUnarchive={onUnarchive}
                    onOpenDetail={openDetail}
                  />
                ))}
              </>
            )}
          </div>
        ) : null}
      </div>

      <PaymentDialog
        key={noticeDialogKey("pay", payNoticeTarget ? [payNoticeTarget] : null)}
        notice={payHandledMessage ? null : payFresh ?? payNoticeTarget}
        notifiesFirst={payNotifiesFirst}
        isPaying={Boolean(
          payNoticeTarget &&
            (payingNoticeId === payNoticeTarget.id || (payNotifiesFirst && markingNoticeId === payNoticeTarget.id))
        )}
        onClose={closePay}
        onConfirm={async (months) => {
          if (!payNoticeTarget) return;
          const noticeId = payNoticeTarget.id;
          setSubmittingPayId(noticeId);
          try {
            // Dropped from "avisar": notify as the current user, then pay. If
            // the payment fails the notice stays "avisado" and the dialog shows the error.
            if (payNotifiesFirst) await onNotifiedAsync(noticeId);
            await onPay(noticeId, months);
            closePay();
          } finally {
            setSubmittingPayId(null);
          }
        }}
      />
      <HandledNoticeDialog title="Registrar pago" message={payHandledMessage} onClose={closePay} />
      <HandledNoticeDialog title="Mover aviso" message={dropMessage} onClose={() => setDropMessage(null)} />

      <NoticeDetailModal
        key={noticeDialogKey("detail", detailNotices)}
        notices={freshDetailNotices}
        noteApi={noteApi}
        common={common}
        now={now}
        markingNoticeId={markingNoticeId}
        payingNoticeId={payingNoticeId}
        revertingNoticeId={revertingNoticeId}
        archivingNoticeId={archivingNoticeId}
        onRequestNotify={requestNotify}
        onRequestNotifyAll={setNotifyTarget}
        onRequestRevert={setRevertTarget}
        onRequestPay={setPayNoticeTarget}
        onRequestArchive={setArchiveTarget}
        onUnarchive={onUnarchive}
        onClose={() => setDetailNotices(null)}
        onRenewPolicy={onRenewPolicy}
        onViewPolicy={(notice) => {
          setDetailNotices(null);
          onViewPolicy(notice);
        }}
      />

      {/* Confirmación de "avisado" con mensaje sugerido listo para copiar */}
      <NotifyDialog
        key={noticeDialogKey("notify", notifyTarget)}
        notices={notifyTarget && notifyPending.length > 0 ? notifyPending : null}
        handledMessages={notifyHandled}
        senderName={noteApi.currentUserName}
        common={common}
        onClose={() => setNotifyTarget(null)}
        onConfirm={() => {
          notifyPending.forEach((notice) => onNotified(notice.id));
          setNotifyTarget(null);
        }}
      />
      <HandledNoticeDialog
        title="Marcar avisado"
        message={notifyTarget && notifyPending.length === 0 ? notifyHandled.join(" ") : null}
        onClose={() => setNotifyTarget(null)}
      />

      {/* Confirmación para volver atrás el estado de un aviso */}
      <ConfirmDialog
        isOpen={Boolean(revertTarget) && !revertHandledMessage}
        title={(revertFresh ?? revertTarget)?.status === "pagado" ? "Revertir pago" : "Volver a «Avisar»"}
        message={
          (revertFresh ?? revertTarget)?.status === "pagado"
            ? `¿Revertir el pago de ${(revertFresh ?? revertTarget)?.policies?.clients?.full_name ?? "este aviso"}? El aviso vuelve a la columna "Avisados".`
            : `¿Volver el aviso de ${(revertFresh ?? revertTarget)?.policies?.clients?.full_name ?? "este asegurado"} a "Avisar"? Va a quedar de nuevo como pendiente de contactar.`
        }
        confirmLabel={(revertFresh ?? revertTarget)?.status === "pagado" ? "Revertir pago" : "Volver atrás"}
        tone="warning"
        isBusy={Boolean(revertTarget && revertingNoticeId === revertTarget.id)}
        onClose={() => setRevertTarget(null)}
        onConfirm={() => {
          if (revertTarget) onRevert(revertTarget.id);
          setRevertTarget(null);
        }}
      />
      <HandledNoticeDialog title="Revertir estado" message={revertHandledMessage} onClose={() => setRevertTarget(null)} />

      {/* Confirmación para archivar un aviso impago */}
      <ConfirmDialog
        isOpen={Boolean(archiveTarget) && !archiveHandledMessage}
        title="Archivar aviso impago"
        message={archiveConfirmMessage(archiveFresh ?? archiveTarget)}
        confirmLabel="Archivar"
        tone="warning"
        isBusy={Boolean(archiveTarget && archivingNoticeId === archiveTarget.id)}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (archiveTarget) onArchive(archiveTarget.id);
          setArchiveTarget(null);
        }}
      />
      <HandledNoticeDialog title="Archivar aviso" message={archiveHandledMessage} onClose={() => setArchiveTarget(null)} />
    </div>
  );
}

const noop = () => undefined;

function archiveConfirmMessage(notice: Notice | null) {
  const name = notice?.policies?.clients?.full_name ?? "este asegurado";
  const policy = notice?.policies?.policy_number ? ` (póliza #${notice.policies.policy_number})` : "";
  const due = notice ? `, que venció el ${formatDate(notice.due_date)}` : "";
  return `¿Archivar el aviso de ${name}${policy}${due}? Sale del tablero y del dashboard. Lo vas a ver en Archivados o con el buscador, y lo podés desarchivar cuando quieras.`;
}

// Marca de un aviso archivado: solo se ve cuando se lo encontró con el buscador.
function ArchivedTag({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-600 ${className}`}
    >
      <Archive size={10} />
      Archivado
    </span>
  );
}

const GONE_NOTICE_MESSAGE = "Este aviso ya no está disponible: otra persona lo eliminó o lo modificó.";

// Cartel cuando el aviso ya lo resolvió otra persona: dice qué pasó y solo deja
// cerrar, para no avisar ni cobrar dos veces.
function HandledNoticeDialog({
  title,
  message,
  onClose
}: {
  title: string;
  message: string | null;
  onClose: () => void;
}) {
  return (
    <Modal title={title} isOpen={Boolean(message)} closeOnEscape onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm leading-relaxed text-slate-600" role="status">
          {message}
        </p>
        <div className="sp-modal-actions">
          <button type="button" className="sp-primary-action" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </div>
    </Modal>
  );
}

// Confirmación de "marcar avisado" con el mensaje sugerido para el cliente,
// listo para copiar y mandar por WhatsApp. Se adapta al tipo de seguro y a
// la cantidad de vencimientos (aviso simple o agrupado). El mensaje no se
// muestra entero: se copia con un botón y la vista previa es opcional.
function NotifyDialog({
  notices,
  handledMessages,
  senderName,
  common,
  onClose,
  onConfirm
}: {
  notices: Notice[] | null;
  /** Nombre del usuario logueado, para presentarse en el mensaje. */
  senderName: string;
  common: ApiCommonOptions;
  /** Vencimientos del grupo que otra persona ya resolvió: se muestran y no se vuelven a avisar. */
  handledMessages: string[];
  onClose: () => void;
  onConfirm: () => void;
}) {
  // El mensaje se arma solo si lo piden con "Generar mensaje" (antes se
  // consultaba a La Perseverancia apenas se abría el diálogo).
  const [messageMode, setMessageMode] = useState<MessageMode | null>(null);
  const isOpen = Boolean(notices && notices.length > 0);
  const client = notices?.[0]?.policies?.clients;
  const clientName = client?.full_name ?? "el asegurado";
  const many = Boolean(notices && notices.length > 1);

  return (
    <Modal
      title={many ? `Marcar avisados (${notices?.length})` : "Marcar avisado"}
      isOpen={isOpen}
      closeOnEscape
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        {/* Resumen: a quién se avisa y de qué pólizas */}
        <div className="sp-notify-summary">
          <span className="sp-notify-summary-icon" aria-hidden="true">
            <Bell size={16} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="m-0 truncate text-[14.5px] font-semibold text-slate-900">{clientName}</p>
            <p className="m-0 text-xs text-slate-600">
              {many ? `Quedan como avisados ${notices?.length} vencimientos` : "Queda como avisado el vencimiento"}
            </p>
            <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
              {(notices ?? []).map((notice) => (
                <li key={notice.id} className="sp-notify-summary-row">
                  <span className="truncate font-semibold text-slate-800">
                    N° {notice.policies?.policy_number ?? "s/n"}
                    {notice.policies?.vehicle_plate ? ` · ${notice.policies.vehicle_plate}` : ""}
                  </span>
                  <span className="truncate text-slate-600">{notice.policies?.insurance_companies?.name ?? ""}</span>
                  <span className="shrink-0 text-slate-600">Vence {formatDate(notice.due_date)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        {handledMessages.length > 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800" role="status">
            {handledMessages.map((message) => (
              <p key={message} className="m-0">
                {message}
              </p>
            ))}
          </div>
        ) : null}
        {/* Antes del mensaje: si el asegurado tiene requisitos para contactarlo,
            hay que verlos ahora y no después de mandarlo. */}
        <ClientNote note={client?.notes} />
        {notices && notices.length > 0 && messageMode ? (
          <GeneratedMessagePanel
            notices={notices}
            senderName={senderName}
            common={common}
            mode={messageMode}
            onModeChange={setMessageMode}
            onClose={() => setMessageMode(null)}
          />
        ) : null}
        <div className="sp-notice-actions">
          <button type="button" className="sp-secondary-action" onClick={onClose}>
            Cancelar
          </button>
          <span className="sp-notice-actions-main">
            {notices && notices.length > 0 && !messageMode ? (
              <GenerateMessageButton onClick={() => setMessageMode(initialMessageMode(notices))} />
            ) : null}
            <button type="button" className="sp-primary-action" onClick={onConfirm}>
              <Bell size={14} />
              {many ? "Confirmar avisados" : "Confirmar avisado"}
            </button>
          </span>
        </div>
      </div>
    </Modal>
  );
}

// Detalle de uno o varios avisos del mismo asegurado: contacto arriba, una
// sección por póliza con su estado y sus acciones, y el aviso masivo al pie.
function NoticeDetailModal({
  notices,
  noteApi,
  common,
  now,
  markingNoticeId,
  payingNoticeId,
  revertingNoticeId,
  archivingNoticeId,
  onRequestNotify,
  onRequestNotifyAll,
  onRequestRevert,
  onRequestPay,
  onRequestArchive,
  onUnarchive,
  onClose,
  onViewPolicy,
  onRenewPolicy
}: {
  notices: Notice[] | null;
  noteApi: NoticeNoteApi;
  common: ApiCommonOptions;
  now: number;
  markingNoticeId: string | null;
  payingNoticeId: string | null;
  revertingNoticeId: string | null;
  archivingNoticeId: string | null;
  onRequestNotify: (notice: Notice) => void;
  onRequestNotifyAll: (notices: Notice[]) => void;
  onRequestRevert: (notice: Notice) => void;
  onRequestPay: (notice: Notice) => void;
  onRequestArchive: (notice: Notice) => void;
  onUnarchive: (id: string) => void;
  onClose: () => void;
  onViewPolicy: (notice: Notice) => void;
  onRenewPolicy: (policyId: string, policyNumber: string) => Promise<unknown>;
}) {
  // Panel del mensaje: se abre con "Generar mensaje". Con La Perseverancia
  // pregunta si va con link de pago y recién ahí se consultan las opciones.
  const [messageMode, setMessageMode] = useState<MessageMode | null>(null);
  const first = notices?.[0];
  if (!notices || !first) {
    return <Modal title="Detalle del aviso" isOpen={false} onClose={onClose}><div /></Modal>;
  }

  const client = first.policies?.clients;
  const contact = noticeContactOf(client);
  const minDays = Math.min(...notices.map((notice) => getDaysUntilDue(notice.due_date)));
  const showCopy = notices.some((notice) => notice.status !== "pagado");
  const pending = pendingNotices(notices);
  const currentUserId = noteApi.currentUserId || null;
  const recent = notices.flatMap((notice) => {
    const handling = recentHandlingByOther(notice, currentUserId, now);
    return handling ? [{ notice, handling }] : [];
  });

  // El panel del mensaje (y sus links) se descarta cada vez que se cierra el detalle.
  const handleClose = () => {
    setMessageMode(null);
    onClose();
  };

  return (
    <Modal
      title={notices.length > 1 ? `Detalle de ${notices.length} avisos` : "Detalle del aviso"}
      isOpen
      closeOnEscape
      onClose={handleClose}
    >
      <div className="flex flex-col gap-4">
        {/* Cabecera: asegurado + urgencia. El estado va en cada póliza. */}
        <div className="min-w-0">
          <h3 className="m-0 truncate text-xl font-bold text-slate-900">{client?.full_name ?? "Sin cliente"}</h3>
          <p className="m-0 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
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

        {/* Otra persona resolvió un aviso mientras este detalle estaba abierto */}
        {recent.map(({ notice, handling }) => (
          <RecentHandlingBanner
            key={notice.id}
            handling={handling}
            now={now}
            policyNumber={notice.policies?.policy_number}
            variant="modal"
          />
        ))}

        {/* Contacto: texto plano, solo se copia */}
        {contact ? <ContactBlock contact={contact} variant="modal" /> : null}

        <ClientNote note={client?.notes} />

        {/* Una sección por póliza, cada una con su estado y sus acciones */}
        {notices.map((notice) => (
          <PolicyShowcase
            key={notice.id}
            notice={notice}
            noteApi={noteApi}
            now={now}
            isMarkingNotified={markingNoticeId === notice.id}
            isPaying={payingNoticeId === notice.id}
            isReverting={revertingNoticeId === notice.id}
            isArchiving={archivingNoticeId === notice.id}
            onRequestNotify={onRequestNotify}
            onRequestRevert={onRequestRevert}
            onRequestPay={onRequestPay}
            onRequestArchive={onRequestArchive}
            onUnarchive={onUnarchive}
            onViewPolicy={onViewPolicy}
            onRenewPolicy={onRenewPolicy}
          />
        ))}

        {showCopy && messageMode ? (
          <GeneratedMessagePanel
            notices={notices}
            senderName={noteApi.currentUserName}
            common={common}
            mode={messageMode}
            onModeChange={setMessageMode}
            onClose={() => setMessageMode(null)}
          />
        ) : null}

        <div className="sp-notice-actions border-t border-slate-100 pt-3">
          <button type="button" className="sp-secondary-action" onClick={handleClose}>Cerrar</button>
          <span className="sp-notice-actions-main">
            {showCopy && !messageMode ? (
              <GenerateMessageButton onClick={() => setMessageMode(initialMessageMode(notices))} />
            ) : null}
            {pending.length > 0 ? (
              <button type="button" className="sp-primary-action" onClick={() => onRequestNotifyAll(pending)}>
                <Bell size={14} />
                {pending.length > 1 ? `Marcar avisados (${pending.length})` : "Marcar avisado"}
              </button>
            ) : null}
          </span>
        </div>
      </div>
    </Modal>
  );
}

// Sección de una póliza dentro del detalle: estado propio, datos clave en
// columnas, quién la avisó o cobró, sus acciones y las notas internas.
function PolicyShowcase({
  notice,
  noteApi,
  now,
  isMarkingNotified,
  isPaying,
  isReverting,
  isArchiving,
  onRequestNotify,
  onRequestRevert,
  onRequestPay,
  onRequestArchive,
  onUnarchive,
  onViewPolicy,
  onRenewPolicy
}: {
  notice: Notice;
  noteApi: NoticeNoteApi;
  now: number;
  isMarkingNotified: boolean;
  isPaying: boolean;
  isReverting: boolean;
  isArchiving: boolean;
  onRequestNotify: (notice: Notice) => void;
  onRequestRevert: (notice: Notice) => void;
  onRequestPay: (notice: Notice) => void;
  onRequestArchive: (notice: Notice) => void;
  onUnarchive: (id: string) => void;
  onViewPolicy: (notice: Notice) => void;
  onRenewPolicy: (policyId: string, policyNumber: string) => Promise<unknown>;
}) {
  const [isRenewing, setIsRenewing] = useState(false);
  const company = notice.policies?.insurance_companies;
  const policy = notice.policies;
  const previousLabel = previousNumbersLabel(policy);
  const currentUserId = noteApi.currentUserId || null;
  // Una póliza pagada conserva quién la avisó antes de cobrarla.
  const notifiedLine =
    notice.status === "pagado" ? describeNoticeHandlingLine({ ...notice, status: "avisado" }, currentUserId, now) : null;
  const hasOwnActions = noticeActionsFor(notice.status).some(({ kind }) => !MODAL_OMITTED_ACTIONS.includes(kind));
  const archived = isNoticeArchived(notice);
  const archivedLine = archived ? describeArchivedLine(notice, currentUserId) : null;

  return (
    <div className="rounded-xl border border-slate-200">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-semibold text-slate-900">{company?.name ?? "Sin compañía"}</span>
          <span className="block text-xs text-slate-600">{notice.policies?.branch ?? "Rama"}</span>
          {policy?.policy_number ? (
            <span className="sp-policy-number-line">
              <span className="sp-policy-number">#{policy.policy_number}</span>
              {policy.id ? (
                <PolicyNumberTools
                  policyNumber={policy.policy_number}
                  isRenewing={isRenewing}
                  onRenew={() => setIsRenewing((open) => !open)}
                />
              ) : null}
            </span>
          ) : null}
          {previousLabel ? <span className="block truncate text-[11px] text-slate-500">{previousLabel}</span> : null}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className={noticeStatusPill(notice.status)}>
            {notice.status === "avisar" ? "Por avisar" : notice.status === "avisado" ? "Avisado" : "Pagado"}
          </span>
          {archived ? <ArchivedTag /> : null}
        </span>
      </div>
      {isRenewing && policy?.id ? (
        <div className="border-b border-slate-100 px-4 py-3">
          <RenewPolicyInline
            currentNumber={policy.policy_number}
            onClose={() => setIsRenewing(false)}
            onRenew={(policyNumber) => onRenewPolicy(policy.id, policyNumber)}
          />
        </div>
      ) : null}
      <div className="grid grid-cols-3 gap-3 px-4 py-3 max-[520px]:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">Vencimiento</span>
          <span className="truncate text-[13px] font-semibold text-slate-800">{formatDate(notice.due_date)}</span>
        </div>
        {notice.policies?.vehicle_plate ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">Patente</span>
            <span className="truncate text-[13px] font-semibold text-slate-800">{notice.policies.vehicle_plate}</span>
          </div>
        ) : null}
        {notice.status === "pagado" && notice.paid_interval_months ? (
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">Pagó</span>
            <span className="truncate text-[13px] font-semibold text-emerald-700">
              {capitalizeFirst(intervalLabel(notice.paid_interval_months))}
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-2.5 border-t border-slate-100 px-4 py-3">
        {archivedLine ? <p className="m-0 text-xs font-medium text-slate-600">{archivedLine}</p> : null}
        {notifiedLine ? <p className="m-0 text-xs font-medium text-blue-700">{notifiedLine.text}</p> : null}
        <NoticeHandledLine notice={notice} currentUserId={currentUserId} now={now} className="m-0" />
        {/* Avisar es una sola acción para todas las pólizas (pie del detalle),
            así que acá quedan solo las acciones propias de cada póliza. */}
        {hasOwnActions ? (
          <div className="flex gap-2">
            <NoticeActionButtons
              notice={notice}
              isMarkingNotified={isMarkingNotified}
              isPaying={isPaying}
              isReverting={isReverting}
              onRequestNotify={onRequestNotify}
              onRequestRevert={onRequestRevert}
              onRequestPay={onRequestPay}
              size="modal"
              omit={MODAL_OMITTED_ACTIONS}
            />
          </div>
        ) : null}
        <button
          type="button"
          className="inline-flex w-fit items-center gap-1 rounded text-xs font-semibold text-[color:var(--org-primary)] transition-opacity hover:opacity-75 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)]"
          onClick={() => onViewPolicy(notice)}
        >
          <FileText size={12} />
          Ver póliza
        </button>
        <ArchiveAction
          notice={notice}
          size="modal"
          isArchiving={isArchiving}
          onRequestArchive={onRequestArchive}
          onUnarchive={onUnarchive}
        />
        {/* Notas internas editables: la tarjeta del tablero quedó minimalista,
            así que el alta/baja de notas vive acá en el detalle. */}
        <NoticeNotes notice={notice} noteApi={noteApi} />
      </div>
    </div>
  );
}

// "Archivado por vos el 21/12/2026, 11:30." Quién y cuándo, como las demás líneas.
function describeArchivedLine(notice: Notice, currentUserId: string | null) {
  const by = notice.archived_by;
  const who = by ? (by.id === currentUserId ? "vos" : by.full_name) : null;
  const when = notice.archived_at ? formatDateTime(notice.archived_at) : "";
  return `Archivado${who ? ` por ${who}` : ""}${when ? ` el ${when}` : ""}. No aparece en el tablero ni en el dashboard.`;
}

function FiltersPanel({
  companies,
  branches,
  filters,
  onChange
}: {
  companies: InsuranceCompany[];
  branches: string[];
  filters: NoticeFilters;
  onChange: (filters: NoticeFilters) => void;
}) {
  const hasFilters = Object.entries(filters).some(([key, value]) => {
    if (key === "companyId" || key === "branch" || key === "status") return value !== "all";
    return Boolean(value);
  });

  const update = (key: keyof NoticeFilters, value: string) => {
    onChange({ ...filters, [key]: value });
  };

  return (
    <div className="sp-filters">
      <div className="sp-search">
        <Search size={15} />
        <input
          placeholder="Cliente, póliza N°, patente..."
          value={filters.search}
          onChange={(event) => update("search", event.target.value)}
        />
      </div>
      <select value={filters.companyId} onChange={(event) => update("companyId", event.target.value)}>
        <option value="all">Todas las compañías</option>
        {companies.map((company) => (
          <option key={company.id} value={company.id}>
            {company.name}
          </option>
        ))}
      </select>
      <select value={filters.branch} onChange={(event) => update("branch", event.target.value)}>
        <option value="all">Todas las ramas</option>
        {branches.map((branch) => (
          <option key={branch} value={branch}>
            {branch}
          </option>
        ))}
      </select>
      <select value={filters.status} onChange={(event) => update("status", event.target.value)}>
        <option value="all">Todos</option>
        <option value="avisar">Avisar</option>
        <option value="avisado">Avisado</option>
        <option value="pagado">Pagado</option>
      </select>
      <DatePicker
        value={filters.dateFrom}
        onChange={(value) => update("dateFrom", value)}
        placeholder="Desde"
        ariaLabel="Desde"
      />
      <DatePicker
        value={filters.dateTo}
        onChange={(value) => update("dateTo", value)}
        placeholder="Hasta"
        ariaLabel="Hasta"
      />
      {hasFilters ? (
        <button className="sp-clear-filter" type="button" onClick={() => onChange(EMPTY_NOTICE_FILTERS)}>
          <X size={14} />
          Limpiar
        </button>
      ) : null}
    </div>
  );
}

// Enter y Espacio abren el detalle solo cuando el foco está en la tarjeta misma:
// si viene de un botón interno (copiar, avisar, pagar), ese botón maneja la tecla.
function openOnKey(event: React.KeyboardEvent, open: () => void) {
  if (event.target !== event.currentTarget) return;
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    open();
  }
}

const CARD_CLASS =
  "cursor-pointer rounded-xl border bg-white p-3 transition-colors hover:bg-slate-50/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)]";

// Tarjeta del tablero: titular, póliza y vencimiento, contacto para copiar,
// quién la resolvió y las acciones del estado. La tarjeta entera abre el
// detalle, salvo los botones.
function NoticeCard({
  notice,
  isMarkingNotified,
  isPaying,
  isReverting,
  isArchiving,
  currentUserId,
  now,
  onRequestNotify,
  onRequestRevert,
  onRequestPay,
  onRequestArchive,
  onUnarchive,
  onOpenDetail
}: {
  notice: Notice;
  isMarkingNotified: boolean;
  isPaying: boolean;
  isReverting: boolean;
  isArchiving: boolean;
  onRequestArchive: (notice: Notice) => void;
  onUnarchive: (id: string) => void;
  currentUserId: string | null;
  now: number;
  onRequestNotify: (notice: Notice) => void;
  onRequestRevert: (notice: Notice) => void;
  onRequestPay: (notice: Notice) => void;
  onOpenDetail: (notice: Notice) => void;
}) {
  const client = notice.policies?.clients;
  const company = notice.policies?.insurance_companies;
  const days = getDaysUntilDue(notice.due_date);
  const clientName = client?.full_name ?? "Sin cliente";
  const contact = noticeContactOf(client);
  const recent = recentHandlingByOther(notice, currentUserId, now);

  return (
    <article
      role="button"
      tabIndex={0}
      className={`${CARD_CLASS} ${recent ? "border-blue-600" : "border-slate-200 hover:border-slate-300"}`}
      onClick={() => onOpenDetail(notice)}
      onKeyDown={(event) => openOnKey(event, () => onOpenDetail(notice))}
    >
      {recent ? <RecentHandlingBanner handling={recent} now={now} variant="card" /> : null}
      <div className="flex items-start justify-between gap-2">
        <h4 className="m-0 min-w-0 truncate text-[15px] font-semibold leading-snug text-slate-900">{clientName}</h4>
        <DueChip days={days} status={notice.status} />
      </div>
      {isNoticeArchived(notice) ? <ArchivedTag className="mt-1" /> : null}
      <p className="m-0 mt-1 truncate text-xs text-slate-600">
        {company?.name ?? "Sin compañía"}
        {notice.policies?.policy_number ? ` · #${notice.policies.policy_number}` : ""}
        {notice.policies?.vehicle_plate ? ` · ${notice.policies.vehicle_plate}` : ""}
      </p>
      <p className="m-0 mt-0.5 truncate text-xs text-slate-600">
        {notice.policies?.branch ?? "Rama"} · Vence el {formatDate(notice.due_date)}
      </p>
      <ClientNote note={client?.notes} variant="card" />
      <NoticeHandledLine notice={notice} currentUserId={currentUserId} now={now} />
      {contact ? <ContactBlock contact={contact} variant="card" /> : null}

      <NoticeActions
        notice={notice}
        isMarkingNotified={isMarkingNotified}
        isPaying={isPaying}
        isReverting={isReverting}
        onRequestNotify={onRequestNotify}
        onRequestRevert={onRequestRevert}
        onRequestPay={onRequestPay}
      />
      <ArchiveAction
        notice={notice}
        size="card"
        isArchiving={isArchiving}
        onRequestArchive={onRequestArchive}
        onUnarchive={onUnarchive}
      />
    </article>
  );
}

// Tarjeta agrupada: varios vencimientos del mismo asegurado a ≤5 días entre sí.
// Se lo contacta una sola vez; el pago se registra por póliza.
function NoticeGroupCard({
  notices,
  markingNoticeId,
  payingNoticeId,
  revertingNoticeId,
  currentUserId,
  now,
  onRequestNotifyAll,
  onRequestRevert,
  onRequestPay,
  onOpenDetail
}: {
  notices: Notice[];
  markingNoticeId: string | null;
  payingNoticeId: string | null;
  revertingNoticeId: string | null;
  currentUserId: string | null;
  now: number;
  onRequestNotifyAll: (notices: Notice[]) => void;
  onRequestRevert: (notice: Notice) => void;
  onRequestPay: (notice: Notice) => void;
  onOpenDetail: (notices: Notice[]) => void;
}) {
  const first = notices[0];
  if (!first) return null;
  const client = first.policies?.clients;
  const clientName = client?.full_name ?? "Sin cliente";
  const contact = noticeContactOf(client);
  const status = first.status;
  const minDays = Math.min(...notices.map((notice) => getDaysUntilDue(notice.due_date)));
  const busy = notices.some(
    (notice) =>
      markingNoticeId === notice.id || payingNoticeId === notice.id || revertingNoticeId === notice.id
  );
  const spin = <Loader2 size={13} className="animate-spin" />;
  // Un solo cartel por tarjeta: el cambio más reciente de otra persona.
  const recent = notices.reduce<NoticeHandling | null>((latest, notice) => {
    const handling = recentHandlingByOther(notice, currentUserId, now);
    return handling && (!latest || handling.atMs > latest.atMs) ? handling : latest;
  }, null);
  const handledNotice = notices.find((notice) => describeNoticeHandlingLine(notice, currentUserId, now));

  return (
    <article
      role="button"
      tabIndex={0}
      className={`${CARD_CLASS} ${recent ? "border-blue-600" : "border-slate-200 hover:border-slate-300"}`}
      onClick={() => onOpenDetail(notices)}
      onKeyDown={(event) => openOnKey(event, () => onOpenDetail(notices))}
    >
      {recent ? <RecentHandlingBanner handling={recent} now={now} variant="card" /> : null}
      <div className="flex items-start justify-between gap-2">
        <h4 className="m-0 min-w-0 truncate text-[15px] font-semibold leading-snug text-slate-900">{clientName}</h4>
        <DueChip days={minDays} status={status} />
      </div>
      {notices.some(isNoticeArchived) ? <ArchivedTag className="mt-1" /> : null}
      <p className="m-0 mt-1 flex items-center gap-1 truncate text-xs text-slate-600">
        <Layers size={11} className="shrink-0" />
        {notices.length} pólizas con vencimientos juntos
      </p>
      <ClientNote note={client?.notes} variant="card" />
      {handledNotice ? <NoticeHandledLine notice={handledNotice} currentUserId={currentUserId} now={now} /> : null}
      {contact ? <ContactBlock contact={contact} variant="card" /> : null}

      {/* Una línea por póliza: compañía · número a la izquierda, fecha a la derecha */}
      <div className="mt-2 flex flex-col divide-y divide-slate-100 border-t border-slate-100">
        {notices.map((notice) => {
          const rowBusy =
            markingNoticeId === notice.id || payingNoticeId === notice.id || revertingNoticeId === notice.id;
          const policyLabel = notice.policies?.policy_number ? ` de la póliza ${notice.policies.policy_number}` : "";
          return (
            <div key={notice.id} className="flex items-center gap-2 py-1.5">
              <span className="min-w-0 flex-1 truncate text-xs text-slate-700">
                {notice.policies?.insurance_companies?.name ?? "Sin compañía"}
                {notice.policies?.policy_number ? ` · #${notice.policies.policy_number}` : ""}
              </span>
              <span className="shrink-0 text-[11px] tabular-nums text-slate-600">{formatDate(notice.due_date)}</span>
              {status === "avisado" ? (
                <button
                  type="button"
                  aria-label={`Registrar pago${policyLabel}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)] disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRequestPay(notice);
                  }}
                  disabled={rowBusy}
                >
                  {payingNoticeId === notice.id ? spin : <CheckCircle size={11} />}
                  Pagar
                </button>
              ) : null}
              {status === "pagado" ? (
                <button
                  type="button"
                  aria-label={`Revertir pago${policyLabel}`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-600 transition-colors hover:bg-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)] disabled:cursor-not-allowed disabled:opacity-60"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRequestRevert(notice);
                  }}
                  disabled={rowBusy}
                >
                  {revertingNoticeId === notice.id ? spin : <RotateCcw size={11} />}
                  Revertir
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {status === "avisar" ? (
        <div className="border-t border-slate-100 pt-2">
          <button
            type="button"
            className="inline-flex min-h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-blue-50 py-1.5 text-[12.5px] font-semibold text-blue-800 transition-colors hover:bg-blue-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)] disabled:cursor-not-allowed disabled:opacity-60"
            onClick={(event) => {
              event.stopPropagation();
              onRequestNotifyAll(notices);
            }}
            disabled={busy}
          >
            {busy ? spin : <Bell size={13} />}
            Marcar avisados ({notices.length})
          </button>
        </div>
      ) : null}
    </article>
  );
}

function NoticeListRow({
  notice,
  isMarkingNotified,
  isPaying,
  isReverting,
  isArchiving,
  onRequestNotify,
  onRequestRevert,
  onRequestPay,
  onRequestArchive,
  onUnarchive,
  onOpenDetail,
  compact
}: {
  notice: Notice;
  isMarkingNotified: boolean;
  isPaying: boolean;
  isReverting: boolean;
  isArchiving: boolean;
  onRequestArchive: (notice: Notice) => void;
  onUnarchive: (id: string) => void;
  onRequestNotify: (notice: Notice) => void;
  onRequestRevert: (notice: Notice) => void;
  onRequestPay: (notice: Notice) => void;
  onOpenDetail: (notice: Notice) => void;
  compact?: boolean;
}) {
  const client = notice.policies?.clients;
  const company = notice.policies?.insurance_companies;
  const days = getDaysUntilDue(notice.due_date);
  const contact = noticeContactOf(client);

  return (
    <div className={`sp-list-row notice ${compact ? "compact" : ""}`}>
      <i style={{ backgroundColor: NOTICE_COLUMNS.find((column) => column.key === notice.status)?.dot }} />
      {/* El teléfono con su botón de copiar queda afuera del área clickeable del
          detalle: un botón dentro de otro botón no es válido. */}
      <div className="sp-list-main">
        <div
          className="cursor-pointer"
          role="button"
          tabIndex={0}
          onClick={() => onOpenDetail(notice)}
          onKeyDown={(event) => openOnKey(event, () => onOpenDetail(notice))}
        >
          <strong>
            {client?.full_name ?? "Sin cliente"}
            {isNoticeArchived(notice) ? <ArchivedTag className="ml-2 align-middle" /> : null}
          </strong>
          <span>
            {company?.name ?? "Sin compañía"}
            {notice.policies?.policy_number ? ` · #${notice.policies.policy_number}` : ""}
            {notice.policies?.vehicle_plate ? ` · ${notice.policies.vehicle_plate}` : ""}
          </span>
          <ClientNote note={client?.notes} variant="card" />
        </div>
        {contact ? <ContactBlock contact={contact} variant="row" /> : null}
      </div>
      <span className="sp-branch-tag">{notice.policies?.branch ?? "Rama"}</span>
      <span className="grid justify-items-start gap-0.5">
        <DueChip days={days} status={notice.status} />
        <em className="text-[11px] not-italic text-slate-600">{formatDate(notice.due_date)}</em>
      </span>
      {!compact ? (
        <NoticeActions
          notice={notice}
          isMarkingNotified={isMarkingNotified}
          isPaying={isPaying}
          isReverting={isReverting}
          onRequestNotify={onRequestNotify}
          onRequestRevert={onRequestRevert}
          onRequestPay={onRequestPay}
          inline
          extra={
            <ArchiveAction
              notice={notice}
              size="row"
              isArchiving={isArchiving}
              onRequestArchive={onRequestArchive}
              onUnarchive={onUnarchive}
            />
          }
        />
      ) : null}
    </div>
  );
}

type NoticeActionHandlers = {
  isMarkingNotified: boolean;
  isPaying: boolean;
  isReverting: boolean;
  onRequestNotify: (notice: Notice) => void;
  onRequestRevert: (notice: Notice) => void;
  onRequestPay: (notice: Notice) => void;
};

// En el detalle, avisar vive solo en el pie y aplica a todas las pólizas.
const MODAL_OMITTED_ACTIONS: readonly NoticeActionKind[] = ["notify"];

// Botones del estado actual del aviso (flujo estricto: avisar -> avisado ->
// pagado). Los usan la tarjeta, la lista y las secciones del detalle, así los
// diálogos de confirmación y las guardas de datos vivos son los mismos.
function NoticeActionButtons({
  notice,
  size,
  isMarkingNotified,
  isPaying,
  isReverting,
  onRequestNotify,
  onRequestRevert,
  onRequestPay,
  omit
}: NoticeActionHandlers & { notice: Notice; size: "card" | "row" | "modal"; omit?: readonly NoticeActionKind[] }) {
  const busy = isMarkingNotified || isPaying || isReverting;
  const sizeClass =
    size === "modal"
      ? "min-h-11 text-[13px]"
      : size === "row"
        ? "min-h-8 px-1 text-[11px]"
        : "min-h-9 text-[12.5px]";
  // Tintes suaves: marcan la acción sin competir con el contenido de la tarjeta.
  const base = `inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)] disabled:cursor-not-allowed disabled:opacity-60 ${sizeClass}`;
  const tone: Record<NoticeActionKind, string> = {
    notify: "bg-blue-50 text-blue-800 hover:bg-blue-100",
    revert: "bg-slate-100 text-slate-600 hover:bg-slate-200",
    pay: "bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
  };
  const handler: Record<NoticeActionKind, (notice: Notice) => void> = {
    notify: onRequestNotify,
    revert: onRequestRevert,
    pay: onRequestPay
  };
  const spinning: Record<NoticeActionKind, boolean> = {
    notify: isMarkingNotified,
    revert: isReverting,
    pay: isPaying
  };
  const icons: Record<NoticeActionKind, typeof Bell> = { notify: Bell, revert: RotateCcw, pay: CheckCircle };
  const iconSize = size === "modal" ? 15 : 13;

  return (
    <>
      {noticeActionsFor(notice.status)
        .filter(({ kind }) => !omit?.includes(kind))
        .map(({ kind, label }) => {
        const Icon = icons[kind];
        return (
          <button
            key={kind}
            type="button"
            className={`${base} ${tone[kind]}`}
            onClick={() => handler[kind](notice)}
            disabled={busy}
          >
            {spinning[kind] ? (
              <Loader2 size={iconSize} className="animate-spin" />
            ) : size === "row" ? null : (
              <Icon size={iconSize} />
            )}
            {label}
          </button>
        );
      })}
    </>
  );
}

function NoticeActions({
  inline,
  extra,
  ...props
}: NoticeActionHandlers & { notice: Notice; inline?: boolean; extra?: React.ReactNode }) {
  const wrap = `mt-2.5 flex gap-1.5 ${inline ? "mt-0" : ""}`;
  // La tarjeta entera abre el detalle: el contenedor corta la propagación.
  const stop = (event: React.MouseEvent) => event.stopPropagation();

  return (
    <div className={wrap} onClick={stop}>
      <NoticeActionButtons {...props} size={inline ? "row" : "card"} />
      {extra}
    </div>
  );
}

// Archivar por impago a la vista: en la tarjeta y en la lista aparece en los
// impagos ya vencidos (los que llevan tiempo sin pagarse); en el detalle, en
// cualquier impago. Un archivado encontrado con el buscador ofrece Desarchivar.
function ArchiveAction({
  notice,
  size,
  isArchiving,
  onRequestArchive,
  onUnarchive
}: {
  notice: Notice;
  size: "card" | "row" | "modal";
  isArchiving: boolean;
  onRequestArchive: (notice: Notice) => void;
  onUnarchive: (id: string) => void;
}) {
  const archived = isNoticeArchived(notice);
  const offer = archived || (canArchiveNotice(notice) && (size === "modal" || getDaysUntilDue(notice.due_date) < 0));
  if (!offer) return null;

  const sizeClass =
    size === "modal"
      ? "min-h-11 w-full text-[13px]"
      : size === "row"
        ? "min-h-8 px-2 text-[11px]"
        : "mt-1.5 min-h-9 w-full text-[12.5px]";
  const iconSize = size === "modal" ? 15 : 13;
  const Icon = isArchiving ? Loader2 : archived ? ArchiveRestore : Archive;

  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-dashed border-slate-300 bg-white font-semibold text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--org-primary)] disabled:cursor-not-allowed disabled:opacity-60 ${sizeClass}`}
      onClick={(event) => {
        event.stopPropagation();
        if (archived) onUnarchive(notice.id);
        else onRequestArchive(notice);
      }}
      onKeyDown={(event) => event.stopPropagation()}
      disabled={isArchiving}
      aria-label={
        archived
          ? `Desarchivar el aviso de ${notice.policies?.clients?.full_name ?? "este asegurado"}`
          : `Archivar por impago el aviso de ${notice.policies?.clients?.full_name ?? "este asegurado"}`
      }
    >
      <Icon size={iconSize} className={isArchiving ? "animate-spin" : undefined} />
      {archived ? "Desarchivar" : size === "row" ? "Archivar" : "Archivar por impago"}
    </button>
  );
}

// Vista "Archivados": todos los impagos archivados, el último archivado arriba.
function ArchivedNoticesPanel({
  notices,
  currentUserId,
  archivingNoticeId,
  onUnarchive,
  onOpenDetail
}: {
  notices: Notice[];
  currentUserId: string | null;
  archivingNoticeId: string | null;
  onUnarchive: (id: string) => void;
  onOpenDetail: (notice: Notice) => void;
}) {
  if (notices.length === 0) {
    return (
      <div className="sp-list-panel">
        <EmptyState
          title="No hay avisos archivados"
          text="Los impagos que archives desde el tablero o el detalle del aviso van a aparecer acá."
        />
      </div>
    );
  }

  return (
    <div className="sp-list-panel">
      <div className="sp-list-header notice">
        <span>Cliente y póliza</span>
        <span>Vencimiento</span>
        <span>Archivado</span>
        <span>Acciones</span>
      </div>
      {notices.map((notice) => {
        const client = notice.policies?.clients;
        const company = notice.policies?.insurance_companies;
        const by = notice.archived_by;
        const who = by ? (by.id === currentUserId ? "vos" : by.full_name) : null;
        return (
          <div key={notice.id} className="sp-list-row notice">
            <i style={{ backgroundColor: NOTICE_COLUMNS.find((column) => column.key === notice.status)?.dot }} />
            <div className="sp-list-main">
              <div
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                onClick={() => onOpenDetail(notice)}
                onKeyDown={(event) => openOnKey(event, () => onOpenDetail(notice))}
              >
                <strong>{client?.full_name ?? "Sin cliente"}</strong>
                <span>
                  {company?.name ?? "Sin compañía"}
                  {notice.policies?.policy_number ? ` · #${notice.policies.policy_number}` : ""}
                  {notice.policies?.vehicle_plate ? ` · ${notice.policies.vehicle_plate}` : ""}
                </span>
              </div>
            </div>
            <span className="grid justify-items-start gap-0.5">
              <span className={noticeStatusPill(notice.status)}>
                {notice.status === "avisar" ? "Por avisar" : notice.status === "avisado" ? "Avisado" : "Pagado"}
              </span>
              <em className="text-[11px] not-italic text-slate-600">{formatDate(notice.due_date)}</em>
            </span>
            <span className="grid justify-items-start gap-0.5 text-[12px] text-slate-700">
              <span>{notice.archived_at ? formatDateTime(notice.archived_at) : "Sin fecha"}</span>
              {who ? <em className="text-[11px] not-italic text-slate-600">por {who}</em> : null}
            </span>
            <span className="flex">
              <ArchiveAction
                notice={notice}
                size="row"
                isArchiving={archivingNoticeId === notice.id}
                onRequestArchive={noop}
                onUnarchive={onUnarchive}
              />
            </span>
          </div>
        );
      })}
    </div>
  );
}

function PaymentDialog({
  notice,
  notifiesFirst,
  isPaying,
  onClose,
  onConfirm
}: {
  notice: Notice | null;
  /** The notice is still "avisar": confirming also marks it as notified by the current user. */
  notifiesFirst: boolean;
  isPaying: boolean;
  onClose: () => void;
  onConfirm: (months: number) => Promise<void>;
}) {
  const [months, setMonths] = useState<number>(notice?.paid_interval_months ?? 1);
  const [error, setError] = useState<string | null>(null);

  const client = notice?.policies?.clients;
  const options = [1, 2, 3, 6, 12];

  return (
    <Modal title="Registrar pago" isOpen={Boolean(notice)} closeOnEscape onClose={() => (isPaying ? undefined : onClose())}>
      <form
        className="sp-pay-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setError(null);
          try {
            await onConfirm(months);
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : "No se pudo registrar el pago.");
          }
        }}
      >
        <p className="sp-pay-client">
          {client?.full_name ?? "Sin cliente"}
          {notice?.policies?.branch ? ` · ${notice.policies.branch}` : ""}
        </p>
        {notifiesFirst ? (
          <p className="sp-pay-question">Al confirmar, el aviso también queda marcado como avisado por vos.</p>
        ) : null}
        <p className="sp-pay-question">¿Cuántos meses pagó el cliente?</p>
        <div className="sp-pay-options">
          {options.map((value) => {
            const selected = months === value;
            return (
              <button
                key={value}
                type="button"
                className={`sp-pay-option ${selected ? "is-selected" : ""}`}
                onClick={() => setMonths(value)}
                disabled={isPaying}
              >
                <span className="sp-pay-option-copy">
                  <strong>{capitalizeFirst(intervalLabel(value))}</strong>
                  <em>Próximo aviso en {value} {value === 1 ? "mes" : "meses"}</em>
                </span>
                {selected ? (
                  <span className="sp-pay-check">
                    <Check size={13} />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        {error ? <div className="sp-pay-error">{error}</div> : null}
        <div className="sp-modal-actions">
          <button type="button" className="sp-secondary-action" onClick={onClose} disabled={isPaying}>
            Cancelar
          </button>
          <button type="submit" className="sp-primary-action" disabled={isPaying}>
            {isPaying ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle size={14} />}
            {isPaying ? "Registrando..." : "Confirmar pago"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// Modal de alta de asegurado, compartido entre el dashboard y la vista de asegurados.
