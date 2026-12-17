"use client";

import { FlaskConical, RotateCcw } from "lucide-react";
import { useMemo, useState } from "react";
import type { Notice } from "@/lib/api";
import {
  DEMO_COMPANIES,
  DEMO_USER,
  buildDemoNotices,
  demoCreatePaymentLink,
  demoFetchPaymentOptions
} from "@/lib/notices-demo";
import type { NoticeNoteApi } from "@/lib/shell-types";
import { PaymentLinksApiProvider, type PaymentLinksApi } from "@/components/notices/payment-link-picker";
import { NoticesView } from "@/components/views/notices-view";

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Organización ficticia: la clave separa la caché de la demo de la de la app.
const DEMO_COMMON = { organizationSlug: "demo" };

/**
 * El tablero de avisos completo con datos de ejemplo en memoria: marcar
 * avisado, revertir, registrar pago, notas, renovar póliza y generar el mensaje
 * con o sin link de pago. Nada sale del navegador y recargar la página vuelve
 * al estado inicial.
 */
export function NoticesDemoView() {
  const [notices, setNotices] = useState<Notice[]>(buildDemoNotices);
  const [busyNoticeId, setBusyNoticeId] = useState<string | null>(null);
  const [deletingNoteId, setDeletingNoteId] = useState<string | null>(null);
  const [markingNoticeId, setMarkingNoticeId] = useState<string | null>(null);
  const [payingNoticeId, setPayingNoticeId] = useState<string | null>(null);
  const [revertingNoticeId, setRevertingNoticeId] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const update = (id: string, change: (notice: Notice) => Notice) =>
    setNotices((current) => current.map((notice) => (notice.id === id ? change(notice) : notice)));

  const markNotified = async (id: string) => {
    setMarkingNoticeId(id);
    await delay(500);
    update(id, (notice) => ({
      ...notice,
      status: "avisado",
      notified_at: new Date().toISOString(),
      notified_by: DEMO_USER
    }));
    setMarkingNoticeId(null);
  };

  const revert = async (id: string) => {
    setRevertingNoticeId(id);
    await delay(500);
    update(id, (notice) =>
      notice.status === "pagado"
        ? { ...notice, status: "avisado", paid_interval_months: null, payment_processed_at: null, payment_processed_by: null }
        : { ...notice, status: "avisar", notified_at: null, notified_by: null }
    );
    setRevertingNoticeId(null);
  };

  const pay = async (id: string, months: number) => {
    setPayingNoticeId(id);
    await delay(600);
    update(id, (notice) => ({
      ...notice,
      status: "pagado",
      paid_interval_months: months,
      payment_processed_at: new Date().toISOString(),
      payment_processed_by: DEMO_USER
    }));
    setPayingNoticeId(null);
  };

  const renewPolicy = async (policyId: string, policyNumber: string) => {
    await delay(600);
    const taken = notices.some((notice) => notice.policies?.policy_number === policyNumber);
    if (taken) throw new Error("Ese número de póliza ya está cargado.");
    setNotices((current) =>
      current.map((notice) => {
        const policy = notice.policies;
        if (!policy || policy.id !== policyId) return notice;
        return {
          ...notice,
          policies: {
            ...policy,
            policy_number: policyNumber,
            previous_policy_numbers: [
              ...(policy.previous_policy_numbers ?? []),
              { number: policy.policy_number, replaced_at: new Date().toISOString(), replaced_by_user_id: DEMO_USER.id }
            ]
          }
        };
      })
    );
  };

  const noteApi: NoticeNoteApi = {
    currentUserId: DEMO_USER.id,
    currentUserName: DEMO_USER.full_name,
    busyNoticeId,
    deletingNoteId,
    onAdd: async (noticeId, note) => {
      setBusyNoticeId(noticeId);
      await delay(400);
      update(noticeId, (notice) => ({
        ...notice,
        notes: [
          ...notice.notes,
          {
            id: `note-${Date.now()}`,
            note,
            created_at: new Date().toISOString(),
            user_id: DEMO_USER.id,
            user: DEMO_USER
          }
        ]
      }));
      setBusyNoticeId(null);
    },
    onDelete: async (noticeId, noteId) => {
      setDeletingNoteId(noteId);
      await delay(400);
      update(noticeId, (notice) => ({ ...notice, notes: notice.notes.filter((note) => note.id !== noteId) }));
      setDeletingNoteId(null);
    }
  };

  // Links de pago de ejemplo: nunca se consulta a La Perseverancia.
  const paymentLinksApi = useMemo<PaymentLinksApi>(() => {
    const numberOf = (policyId: string) =>
      notices.find((notice) => notice.policies?.id === policyId)?.policies?.policy_number ?? policyId;
    return {
      fetchOptions: (policyId) => demoFetchPaymentOptions(policyId, numberOf(policyId)),
      createLink: (policyId, body) => demoCreatePaymentLink(policyId, numberOf(policyId), body)
    };
  }, [notices]);

  const reset = () => {
    setNotices(buildDemoNotices());
    setInfo(null);
  };

  return (
    <section className="sp-main">
      <header className="sp-header">
        <div>
          <h1>Avisos · demo</h1>
          <p>Datos ficticios. No se guarda nada, no se avisa a nadie y los links de pago son de ejemplo.</p>
        </div>
        <div className="sp-header-actions">
          <button type="button" className="sp-secondary-action" onClick={reset}>
            <RotateCcw size={14} />
            Restablecer datos
          </button>
        </div>
      </header>
      <div className="sp-demo-banner" role="note">
        <FlaskConical size={15} aria-hidden="true" />
        <span>
          Abrí un aviso y cambiá de diseño con <strong>Diseño A / B / C</strong>, arriba a la derecha del detalle.
          Martina tiene dos pólizas de La Perseverancia, Jorge una sola, Raúl una que La Perseverancia no encuentra y
          Sofía es de otra compañía.
        </span>
      </div>
      {info ? (
        <div className="sp-demo-banner is-info" role="status">
          <span>{info}</span>
          <button type="button" onClick={() => setInfo(null)}>Entendido</button>
        </div>
      ) : null}
      <div className="sp-workspace">
        <PaymentLinksApiProvider value={paymentLinksApi}>
          <NoticesView
            notices={notices}
            companies={DEMO_COMPANIES}
            isLoading={false}
            markingNoticeId={markingNoticeId}
            payingNoticeId={payingNoticeId}
            revertingNoticeId={revertingNoticeId}
            error={null}
            noteApi={noteApi}
            common={DEMO_COMMON}
            onNotified={(id) => void markNotified(id)}
            onNotifiedAsync={markNotified}
            onRevert={(id) => void revert(id)}
            onPay={pay}
            onRenewPolicy={renewPolicy}
            onViewPolicy={(notice) =>
              setInfo(`En la demo no se abre la ficha de la póliza #${notice.policies?.policy_number ?? ""}.`)
            }
          />
        </PaymentLinksApiProvider>
      </div>
    </section>
  );
}
