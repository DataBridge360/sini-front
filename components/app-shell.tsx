"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { BrandMark } from "@/components/brand-mark";
import {
  Building2,
  CalendarDays,
  ChevronDown,
  FileSpreadsheet,
  FileText,
  LayoutDashboard,
  ListTodo,
  LogOut,
  MoreHorizontal,
  Settings,
  User,
  Users
} from "lucide-react";
import { type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  apiRequest,
  apiUpload,
  authStorage,
  AUTH_CHANGED_EVENT,
  type AuthState,
  type ChangeOrganizationTeamMemberPasswordPayload,
  type Client,
  type CreateOrganizationTeamMemberPayload,
  type DeactivateOrganizationTeamMemberPayload,
  type InsuranceCompany,
  type Notice,
  type NoticeNote,
  type OrganizationSettings,
  type OrganizationTeamMember,
  type Policy,
  type PublicOrganization,
  type UpdateOrganizationTeamMemberPayload,
  type UserProfile
} from "@/lib/api";
import { readTransitionMs, useIsWideScreen } from "@/lib/browser";
import { normalizeHexColor, organizationThemeStyle } from "@/lib/colors";
import { emptyToNull, roleLabel } from "@/lib/format";
import { recordDestination } from "@/lib/gesti-chart-format";
import type { ChartLink } from "@/lib/gesti-parts";
import { activeNotices, countUrgentNotices } from "@/lib/notices";
import {
  type NoticeNoteApi,
  type PolicyActions,
  type PolicyFormValues,
  getTabFromPathname,
  TAB_PATHS,
  type Tab,
  type UpdateOrganizationPayload,
  type UploadLogoPayload,
  type UploadLogoResponse
} from "@/lib/shell-types";
import { FORCED_ORG_SLUG, resolveLoginSlug } from "@/lib/slug";
import { createNoticesFetcher, syncNoticesByIds } from "@/lib/notices-realtime";
import { getRealtimeStatus } from "@/lib/realtime";
import { useRealtimeSync } from "@/lib/use-realtime-sync";
import { Avatar } from "@/components/ui/avatar";
import { LoadingState, PageLoadingHost } from "@/components/ui/states";
import { ToastViewport, type ToastMessage } from "@/components/ui/toast";
import { InstallPrompt } from "@/components/pwa/install-prompt";
import { TaskAlertsBell } from "@/components/notifications/task-alerts-bell";

// Cada vista se carga on-demand (code-split): el usuario solo descarga el chunk
// de la pestaña que visita, y el de login no viaja a usuarios autenticados.
const viewLoading = () => <LoadingState text="Cargando..." />;

// Fallbacks estables: un literal [] nuevo por render invalida la memoizacion aguas abajo.
const NO_NOTICES: Notice[] = [];
const NO_CLIENTS: Client[] = [];
const NO_COMPANIES: InsuranceCompany[] = [];
const NO_POLICIES: Policy[] = [];
const NO_TEAM: OrganizationTeamMember[] = [];

const LoginView = dynamic(() => import("@/components/views/login-view").then((m) => m.LoginView), {
  ssr: false,
  loading: viewLoading
});
const DashboardView = dynamic(() => import("@/components/views/dashboard-view").then((m) => m.DashboardView), {
  ssr: false,
  loading: viewLoading
});
const NoticesView = dynamic(() => import("@/components/views/notices-view").then((m) => m.NoticesView), {
  ssr: false,
  loading: viewLoading
});
const TasksView = dynamic(() => import("@/components/views/tasks-view").then((m) => m.TasksView), {
  ssr: false,
  loading: viewLoading
});
const ClientsView = dynamic(() => import("@/components/views/clients-view").then((m) => m.ClientsView), {
  ssr: false,
  loading: viewLoading
});
const ClientDetailScreen = dynamic(
  () => import("@/components/views/client-detail-screen").then((m) => m.ClientDetailScreen),
  { ssr: false, loading: viewLoading }
);
const PoliciesView = dynamic(() => import("@/components/views/policies-view").then((m) => m.PoliciesView), {
  ssr: false,
  loading: viewLoading
});
const CompaniesView = dynamic(() => import("@/components/views/companies-view").then((m) => m.CompaniesView), {
  ssr: false,
  loading: viewLoading
});
const TeamView = dynamic(() => import("@/components/views/team-view").then((m) => m.TeamView), {
  ssr: false,
  loading: viewLoading
});
const SettingsView = dynamic(() => import("@/components/views/settings-view").then((m) => m.SettingsView), {
  ssr: false,
  loading: viewLoading
});
const ProfileView = dynamic(() => import("@/components/views/profile-view").then((m) => m.ProfileView), {
  ssr: false,
  loading: viewLoading
});
const ClubplazaView = dynamic(() => import("@/components/views/clubplaza-view").then((m) => m.ClubplazaView), {
  ssr: false,
  loading: viewLoading
});
const GestiView = dynamic(() => import("@/components/views/gesti-view").then((m) => m.GestiView), {
  ssr: false,
  loading: viewLoading
});

export function AppShell() {
  const queryClient = useQueryClient();
  const pathname = usePathname();
  const [auth, setAuth] = useState<AuthState | null>(null);
  const [slug, setSlug] = useState("");
  const [hostSlug, setHostSlug] = useState<string | null>(null);
  const [tab, setActiveTab] = useState<Tab>(() => getTabFromPathname(pathname) ?? "dashboard");
  const [clientDetailId, setClientDetailId] = useState<string | null>(null);
  const [openPolicyId, setOpenPolicyId] = useState<string | null>(null);
  // Con qué vista abre Tareas cuando se entra desde afuera (el recuento de
  // finalizadas del dashboard va derecho a Archivadas). La navegación normal
  // siempre vuelve al tablero.
  const [tasksArchived, setTasksArchived] = useState(false);
  // Tarea a abrir al entrar a Tareas. El contador remonta la vista para que
  // abrir otra tarea funcione aunque ya se esté en Tareas.
  const [tasksOpenTaskId, setTasksOpenTaskId] = useState<string | null>(null);
  const [tasksViewKey, setTasksViewKey] = useState(0);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const setTab = useCallback((nextTab: Tab) => {
    setActiveTab(nextTab);

    const nextPath = TAB_PATHS[nextTab];
    if (window.location.pathname === nextPath) return;

    window.history.pushState(
      null,
      "",
      `${nextPath}${window.location.search}${window.location.hash}`
    );
  }, []);

  // Navegación del navegador (atrás/adelante): sincroniza el tab con la URL.
  // Ajuste de estado durante el render (patrón de react.dev) en vez de effect.
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (prevPathname !== pathname) {
    setPrevPathname(pathname);
    const routedTab = getTabFromPathname(pathname);
    if (routedTab) setActiveTab(routedTab);
  }

  // Entrar a Tareas desde otra vista, eligiendo si abre el tablero o Archivadas.
  const openTasks = useCallback(
    (archived: boolean) => {
      setTasksArchived(archived);
      setTasksOpenTaskId(null);
      setTab("tasks");
    },
    [setTab]
  );

  // Entrar a Tareas con el detalle de una tarea abierto.
  const openTask = useCallback(
    (taskId: string) => {
      setTasksArchived(false);
      setTasksOpenTaskId(taskId);
      setTasksViewKey((key) => key + 1);
      setTab("tasks");
    },
    [setTab]
  );

  // Una fila de tabla de Gesti abre el registro que lista (tarea, póliza, asegurado, compañía).
  const openRecord = useCallback(
    (link: ChartLink) => {
      const destination = recordDestination(link);
      if (!destination) return;
      if (destination.tab === "tasks") {
        openTask(destination.taskId);
        return;
      }
      if (destination.tab === "clients") {
        setOpenPolicyId(destination.policyId);
        setClientDetailId(destination.clientId);
      } else {
        setOpenPolicyId(null);
        setClientDetailId(null);
      }
      setTab(destination.tab);
    },
    [openTask, setTab]
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const notify = useCallback((message: string, tone: ToastMessage["tone"] = "success") => {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => dismissToast(id), 4200);
  }, [dismissToast]);

  useEffect(() => {
    queueMicrotask(() => {
      const nextHostSlug = resolveLoginSlug(window.location.hostname, window.location.search);
      setHostSlug(nextHostSlug);
      const stored = authStorage.read();
      if (stored) {
        setAuth(stored);
        const organizationFromHost = stored.organizations.find(
          (organization) => organization.slug === nextHostSlug
        );
        setSlug(FORCED_ORG_SLUG ?? organizationFromHost?.slug ?? stored.organizations[0]?.slug ?? nextHostSlug ?? "");
      } else {
        setSlug(FORCED_ORG_SLUG ?? nextHostSlug ?? "");
      }
    });

    const handleAuthChange = (event: Event) => {
      const nextAuth = (event as CustomEvent<AuthState | null>).detail;
      setAuth(nextAuth);
    };

    window.addEventListener(AUTH_CHANGED_EVENT, handleAuthChange);
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, handleAuthChange);
  }, []);

  const selectedOrganization = useMemo(
    () => auth?.organizations.find((organization) => organization.slug === slug),
    [auth, slug]
  );

  // Escucha los cambios que hacen los demás en la organización y marca para
  // recargar solo lo afectado. Va acá arriba, antes de cualquier return, para no
  // alterar el orden de los hooks cuando todavía no hay sesión.
  useRealtimeSync({
    organizationId: selectedOrganization?.id ?? null,
    slug,
    accessToken: auth?.accessToken ?? null,
    expiresAt: auth?.expiresAt ?? null,
    currentUserId: auth?.user.id ?? null
  });

  const common = {
    token: auth?.accessToken,
    organizationSlug: slug
  };

  const publicOrganization = useQuery({
    queryKey: ["public-organization", slug],
    enabled: Boolean(!auth && slug),
    queryFn: () => apiRequest<PublicOrganization>(`/organizations/slug/${slug}`)
  });

  const clients = useQuery({
    queryKey: ["clients", slug],
    enabled: Boolean(auth && slug),
    queryFn: () => apiRequest<Client[]>("/clients", common)
  });

  const companies = useQuery({
    queryKey: ["insurance-companies", slug],
    enabled: Boolean(auth && slug),
    // Catalogo estable: 5 min sin refetch al cambiar de pestana.
    staleTime: 5 * 60 * 1000,
    queryFn: () => apiRequest<InsuranceCompany[]>("/insurance-companies", common)
  });

  const policies = useQuery({
    queryKey: ["policies", slug],
    enabled: Boolean(auth && slug),
    queryFn: () => apiRequest<Policy[]>("/policies", common)
  });

  const notices = useQuery({
    queryKey: ["notices", slug],
    enabled: Boolean(auth && slug),
    queryFn: () => apiRequest<Notice[]>("/notices", common)
  });

  const canManageOrganization = Boolean(
    auth && (selectedOrganization?.role === "productor" || auth.user.platformRole === "platform_admin")
  );

  // Un rol sin permisos no puede quedar parado en team/settings: el estado se
  // ajusta durante el render y el effect solo corrige la URL (sin setState).
  if (auth && !canManageOrganization && (tab === "team" || tab === "settings")) {
    setActiveTab("dashboard");
  }
  useEffect(() => {
    if (!auth || canManageOrganization) return;
    const routedTab = getTabFromPathname(window.location.pathname);
    if (routedTab === "team" || routedTab === "settings") {
      window.history.replaceState(null, "", TAB_PATHS.dashboard);
    }
  }, [auth, canManageOrganization]);

  const organizationSettings = useQuery({
    queryKey: ["organization-settings", slug],
    enabled: Boolean(auth && slug && canManageOrganization),
    // Branding y datos de soporte cambian poco; las mutaciones lo actualizan via setQueryData.
    staleTime: 5 * 60 * 1000,
    queryFn: () => apiRequest<OrganizationSettings>("/organizations/current", common)
  });

  const organizationTeam = useQuery({
    queryKey: ["organization-team", slug],
    enabled: Boolean(auth && slug && canManageOrganization && tab === "team"),
    retry: false,
    queryFn: () => apiRequest<OrganizationTeamMember[]>("/organizations/current/team", common)
  });

  const login = useMutation({
    mutationFn: (payload: { email: string; password: string }) =>
      apiRequest<AuthState>("/auth/login", { method: "POST", body: payload }),
    onSuccess: (data) => {
      // authStorage.write despacha AUTH_CHANGED_EVENT, que es la única vía que
      // actualiza `auth` (ver listener en el useEffect inicial). Evita doble setAuth.
      authStorage.write(data);
      const organizationFromHost = data.organizations.find(
        (organization) => organization.slug === hostSlug
      );
      setSlug(FORCED_ORG_SLUG ?? organizationFromHost?.slug ?? data.organizations[0]?.slug ?? hostSlug ?? "");
      setLoginError(null);
    },
    onError: (error) => setLoginError(error.message)
  });

  const createClient = useMutation({
    mutationFn: (body: Record<string, FormDataEntryValue>) =>
      apiRequest<Client>("/clients", { ...common, method: "POST", body }),
    onSuccess: () => {
      notify("Asegurado creado.");
      return queryClient.invalidateQueries({ queryKey: ["clients", slug] });
    }
  });

  const createCompany = useMutation({
    mutationFn: (body: Record<string, FormDataEntryValue>) =>
      apiRequest<InsuranceCompany>("/insurance-companies", { ...common, method: "POST", body }),
    onSuccess: () => {
      notify("Compañía creada.");
      return queryClient.invalidateQueries({ queryKey: ["insurance-companies", slug] });
    }
  });

  const createPolicy = useMutation({
    mutationFn: (body: Record<string, FormDataEntryValue | number>) =>
      apiRequest<Policy>("/policies", { ...common, method: "POST", body }),
    onSuccess: async (policy) => {
      await queryClient.invalidateQueries({ queryKey: ["policies", slug] });
      await queryClient.invalidateQueries({ queryKey: ["notices", slug] });
      // Una póliza por débito automático no genera aviso: mandar al tablero de
      // avisos sería mandar a una pantalla donde no pasó nada.
      if (policy?.payment_method === "debito_automatico") {
        notify("Póliza creada. Por débito automático no genera avisos.");
        return;
      }
      // Desde la ficha del asegurado se queda ahí: la póliza aparece en su lista.
      if (tab === "clients" && clientDetailId) {
        notify("Póliza creada.");
        return;
      }
      notify("Póliza creada.");
      setTab("notices");
    }
  });

  const updatePolicy = useMutation({
    mutationFn: ({ policyId, values }: { policyId: string; values: PolicyFormValues }) =>
      apiRequest<Policy>(`/policies/${policyId}`, { ...common, method: "PATCH", body: values }),
    onSuccess: async () => {
      notify("Póliza actualizada.");
      await queryClient.invalidateQueries({ queryKey: ["policies", slug] });
      await queryClient.invalidateQueries({ queryKey: ["notices", slug] });
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
    }
  });

  // Renovación: el servidor guarda el número viejo y fija el nuevo. El número
  // se muestra en pólizas, avisos, detalle de avisos y tareas, así que se
  // refresca todo (las tareas también: muestran el número vigente al crearlas).
  const renewPolicyNumber = useMutation({
    mutationFn: ({ policyId, policyNumber }: { policyId: string; policyNumber: string }) =>
      apiRequest<Policy>(`/policies/${policyId}/renew-number`, { ...common, method: "POST", body: { policyNumber } }),
    onSuccess: async () => {
      notify("Póliza renovada. El número anterior quedó guardado.");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["policies", slug] }),
        queryClient.invalidateQueries({ queryKey: ["notices", slug] })
      ]);
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      void queryClient.invalidateQueries({ queryKey: ["tasks", slug] });
      void queryClient.invalidateQueries({ queryKey: ["task", slug] });
      void queryClient.invalidateQueries({ queryKey: ["tasks-archived", slug] });
    }
  });

  const deletePolicy = useMutation({
    mutationFn: (policyId: string) =>
      apiRequest<{ ok: boolean }>(`/policies/${policyId}`, { ...common, method: "DELETE" }),
    onSuccess: async () => {
      notify("Póliza eliminada.");
      await queryClient.invalidateQueries({ queryKey: ["policies", slug] });
      await queryClient.invalidateQueries({ queryKey: ["notices", slug] });
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
    }
  });

  // Los cambios de avisos se parchean en la caché (sin pedir la lista entera). El
  // aviso propio vuelve por el canal en tiempo real y se confirma con una sola
  // lectura puntual; sin canal conectado se recarga la lista como antes.
  const noticesFetcher = createNoticesFetcher(common);
  const refetchNoticesIfOffline = () =>
    getRealtimeStatus() === "connected"
      ? undefined
      : queryClient.invalidateQueries({ queryKey: ["notices", slug] });
  const patchNotice = (noticeId: string, patch: (notice: Notice) => Notice) =>
    queryClient.setQueryData<Notice[]>(["notices", slug], (prev) =>
      prev ? prev.map((notice) => (notice.id === noticeId ? patch(notice) : notice)) : prev
    );
  const me = auth ? { id: auth.user.id, full_name: auth.user.fullName } : null;
  // Si el servidor rechaza la acción (el aviso ya cambió o se borró) se muestra su
  // respuesta y se trae el estado real de ese aviso.
  const resyncNotice = (noticeId: string, error: Error) => {
    notify(error.message, "error");
    void syncNoticesByIds(queryClient, slug, [noticeId], noticesFetcher);
  };

  const markNotified = useMutation({
    mutationFn: (noticeId: string) =>
      apiRequest<Notice>(`/notices/${noticeId}/notified`, {
        ...common,
        method: "PATCH",
        body: {}
      }),
    onSuccess: (data, noticeId) => {
      notify("Aviso marcado como avisado.");
      // El RPC devuelve la fila sin los joins (cliente/compañía); parcheamos solo
      // el estado en caché para no perder los datos anidados ni refetchear todo.
      patchNotice(noticeId, (notice) => ({
        ...notice,
        status: "avisado",
        notified_at: data?.notified_at ?? new Date().toISOString(),
        notified_by: me
      }));
    },
    onError: (error, noticeId) => resyncNotice(noticeId, error)
  });

  const payNotice = useMutation({
    mutationFn: ({ noticeId, months }: { noticeId: string; months: number }) =>
      apiRequest<{ applied_interval_months?: number }>(`/notices/${noticeId}/pay`, {
        ...common,
        method: "PATCH",
        body: { paymentIntervalMonths: months }
      }),
    onSuccess: (data, { noticeId, months }) => {
      notify("Pago registrado.");
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      patchNotice(noticeId, (notice) => ({
        ...notice,
        status: "pagado",
        paid_interval_months: data?.applied_interval_months ?? months,
        payment_processed_at: new Date().toISOString(),
        payment_processed_by: me
      }));
      // El próximo aviso lo crea el servidor: llega por el canal.
      return refetchNoticesIfOffline();
    },
    onError: (error, { noticeId }) => resyncNotice(noticeId, error)
  });

  const revertNotice = useMutation({
    mutationFn: (noticeId: string) => {
      // Send the status this session sees, so a stale click never steps back twice.
      const status = notices.data?.find((notice) => notice.id === noticeId)?.status;
      const from = status === "pagado" || status === "avisado" ? status : undefined;
      return apiRequest<Notice>(`/notices/${noticeId}/revert`, { ...common, method: "PATCH", body: from ? { from } : {} });
    },
    onSuccess: (data, noticeId) => {
      notify("Estado del aviso revertido.");
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      // La respuesta trae el aviso completo; si el pago se revirtió, el aviso
      // siguiente que se descarta llega por el canal.
      if (data?.id === noticeId) patchNotice(noticeId, () => data);
      return refetchNoticesIfOffline();
    },
    onError: (error, noticeId) => resyncNotice(noticeId, error)
  });

  // Archivar / desarchivar devuelven el aviso completo: se parchea la caché con
  // eso (el resto de las sesiones lo recibe por el canal).
  const archiveNotice = useMutation({
    mutationFn: (noticeId: string) =>
      apiRequest<Notice>(`/notices/${noticeId}/archive`, { ...common, method: "PATCH", body: {} }),
    onSuccess: (data, noticeId) => {
      notify("Aviso archivado. Lo ves en Archivados o con el buscador.");
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      if (data?.id === noticeId) patchNotice(noticeId, () => data);
      return refetchNoticesIfOffline();
    },
    onError: (error, noticeId) => resyncNotice(noticeId, error)
  });

  const unarchiveNotice = useMutation({
    mutationFn: (noticeId: string) =>
      apiRequest<Notice>(`/notices/${noticeId}/unarchive`, { ...common, method: "PATCH", body: {} }),
    onSuccess: (data, noticeId) => {
      notify("Aviso desarchivado. Volvió al tablero.");
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      if (data?.id === noticeId) patchNotice(noticeId, () => data);
      return refetchNoticesIfOffline();
    },
    onError: (error, noticeId) => resyncNotice(noticeId, error)
  });

  const addNoticeNote = useMutation({
    mutationFn: ({ noticeId, note }: { noticeId: string; note: string }) =>
      apiRequest<NoticeNote>(`/notices/${noticeId}/notes`, { ...common, method: "POST", body: { note } }),
    onSuccess: (note, { noticeId }) => {
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      // Un alta propia no vuelve por el canal (se omite al autor): se agrega acá.
      patchNotice(noticeId, (notice) =>
        notice.notes.some((existing) => existing.id === note.id)
          ? notice
          : { ...notice, notes: [...notice.notes, note] }
      );
    }
  });

  const deleteNoticeNote = useMutation({
    mutationFn: ({ noticeId, noteId }: { noticeId: string; noteId: string }) =>
      apiRequest<{ ok: boolean }>(`/notices/${noticeId}/notes/${noteId}`, { ...common, method: "DELETE" }),
    onSuccess: (_data, { noticeId, noteId }) => {
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
      patchNotice(noticeId, (notice) => ({ ...notice, notes: notice.notes.filter((note) => note.id !== noteId) }));
    }
  });

  const updateClient = useMutation({
    mutationFn: ({ clientId, patch }: { clientId: string; patch: Record<string, unknown> }) =>
      apiRequest<Client>(`/clients/${clientId}`, { ...common, method: "PATCH", body: patch }),
    onSuccess: () => {
      notify("Asegurado actualizado.");
      return queryClient.invalidateQueries({ queryKey: ["clients", slug] });
    }
  });

  const deleteClient = useMutation({
    mutationFn: (clientId: string) =>
      apiRequest<{ ok: boolean }>(`/clients/${clientId}`, { ...common, method: "DELETE" }),
    onSuccess: async () => {
      notify("Asegurado eliminado.");
      await queryClient.invalidateQueries({ queryKey: ["clients", slug] });
      await queryClient.invalidateQueries({ queryKey: ["policies", slug] });
      await queryClient.invalidateQueries({ queryKey: ["notices", slug] });
      void queryClient.invalidateQueries({ queryKey: ["policy-notices"] });
    }
  });

  const noticeNoteApi: NoticeNoteApi = {
    currentUserId: auth?.user.id ?? "",
    currentUserName: auth?.user.fullName ?? "",
    busyNoticeId: addNoticeNote.isPending ? addNoticeNote.variables?.noticeId ?? null : null,
    deletingNoteId: deleteNoticeNote.isPending ? deleteNoticeNote.variables?.noteId ?? null : null,
    onAdd: (noticeId, note) => addNoticeNote.mutateAsync({ noticeId, note }).then(() => undefined),
    onDelete: (noticeId, noteId) => deleteNoticeNote.mutateAsync({ noticeId, noteId }).then(() => undefined)
  };

  const updateProfile = useMutation({
    mutationFn: (body: { fullName: string; avatarUrl: string | null }) =>
      apiRequest<UserProfile>("/profile", { ...common, method: "PATCH", body }),
    onSuccess: (profile) => {
      const current = authStorage.read();
      if (current) {
        authStorage.write({ ...current, user: { ...current.user, ...profile } });
      }
      notify("Perfil actualizado.");
    }
  });

  const changePassword = useMutation({
    mutationFn: (body: { currentPassword: string; newPassword: string; confirmPassword: string }) =>
      apiRequest<{ ok: boolean }>("/profile/password", { ...common, method: "PATCH", body }),
    onSuccess: () => notify("Contraseña actualizada.")
  });

  const updateOrganization = useMutation({
    mutationFn: (body: UpdateOrganizationPayload) =>
      apiRequest<OrganizationSettings>("/organizations/current", { ...common, method: "PATCH", body }),
    onSuccess: (organization) => {
      const current = authStorage.read();
      if (current) {
        authStorage.write({
          ...current,
          organizations: current.organizations.map((item) =>
            item.id === organization.id
              ? {
                  ...item,
                  displayName: organization.display_name,
                  logoUrl: organization.logo_url,
                  primaryColor: organization.primary_color,
                  secondaryColor: organization.secondary_color
                }
              : item
          )
        });
      }
      queryClient.setQueryData(["organization-settings", slug], organization);
      notify("Configuración actualizada.");
    }
  });

  const uploadOrganizationLogo = useMutation({
    mutationFn: ({ file, kind }: UploadLogoPayload) =>
      apiUpload<UploadLogoResponse>("/organizations/current/logo", file, {
        token: auth?.accessToken,
        organizationSlug: slug,
        fields: { kind }
      }),
    onSuccess: (result, variables) => {
      if (result.organization) {
        queryClient.setQueryData(["organization-settings", slug], result.organization);
      }
      const current = authStorage.read();
      if (current) {
        authStorage.write({
          ...current,
          organizations: current.organizations.map((item) =>
            item.slug === slug
              ? {
                  ...item,
                  logoUrl: variables.kind === "main" ? result.url : item.logoUrl,
                  loginLogoUrl: variables.kind === "login" ? result.url : item.loginLogoUrl
                }
              : item
          )
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["organization-settings", slug] });
      notify("Logo actualizado.");
    }
  });

  const createOrganizationTeamMember = useMutation({
    mutationFn: (body: CreateOrganizationTeamMemberPayload) =>
      apiRequest<OrganizationTeamMember>("/organizations/current/team", {
        ...common,
        method: "POST",
        body
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organization-team", slug] })
  });

  const updateOrganizationTeamMember = useMutation({
    mutationFn: ({ memberId, body }: { memberId: string; body: UpdateOrganizationTeamMemberPayload }) =>
      apiRequest<OrganizationTeamMember>(`/organizations/current/team/${memberId}`, {
        ...common,
        method: "PATCH",
        body
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organization-team", slug] })
  });

  const changeOrganizationTeamMemberPassword = useMutation({
    mutationFn: ({ memberId, body }: { memberId: string; body: ChangeOrganizationTeamMemberPasswordPayload }) =>
      apiRequest<OrganizationTeamMember>(`/organizations/current/team/${memberId}/password`, {
        ...common,
        method: "PATCH",
        body
      })
  });

  const deactivateOrganizationTeamMember = useMutation({
    mutationFn: ({ memberId, body }: { memberId: string; body: DeactivateOrganizationTeamMemberPayload }) =>
      apiRequest<OrganizationTeamMember>(`/organizations/current/team/${memberId}/deactivate`, {
        ...common,
        method: "PATCH",
        body
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["organization-team", slug] })
  });

  if (!auth) {
    return (
      <LoginView
        brand={publicOrganization.data}
        error={loginError}
        isPending={login.isPending}
        onSubmit={(credentials) => login.mutate(credentials)}
      />
    );
  }

  const allNotices = notices.data ?? NO_NOTICES;
  // Los archivados solo se ven en Avisos (al buscarlos): el dashboard no los cuenta.
  const boardNotices = activeNotices(allNotices);
  const allClients = clients.data ?? NO_CLIENTS;
  const allCompanies = companies.data ?? NO_COMPANIES;
  const allPolicies = policies.data ?? NO_POLICIES;
  const policyActions: PolicyActions = {
    clients: allClients,
    companies: allCompanies,
    isSaving: updatePolicy.isPending,
    isDeleting: deletePolicy.isPending,
    isCreating: createPolicy.isPending,
    onCreate: (values) => createPolicy.mutateAsync(values),
    onUpdate: (policyId, values) => updatePolicy.mutateAsync({ policyId, values }),
    onDelete: (policyId) => deletePolicy.mutateAsync(policyId),
    onRenewNumber: (policyId, policyNumber) => renewPolicyNumber.mutateAsync({ policyId, policyNumber })
  };
  const shellTheme = organizationThemeStyle({
    primaryColor:
      organizationSettings.data?.primary_color ??
      selectedOrganization?.primaryColor ??
      null,
    secondaryColor:
      organizationSettings.data?.secondary_color ??
      selectedOrganization?.secondaryColor ??
      null
  });

  return (
    <main
      className={`sp-shell app-redesign ${tab === "settings" ? "settings-page-mode" : ""} ${tab === "gesti" ? "gesti-page-mode" : ""}`}
      style={shellTheme}
    >
      <Sidebar
        tab={tab}
        setTab={(next) => {
          setClientDetailId(null);
          setOpenPolicyId(null);
          // Desde la navegación, Tareas siempre abre en el tablero.
          setTasksArchived(false);
          setTasksOpenTaskId(null);
          setTab(next);
        }}
        urgentCount={countUrgentNotices(allNotices)}
        canManageOrganization={canManageOrganization}
        organizationName={
          organizationSettings.data?.display_name ??
          selectedOrganization?.displayName ??
          "SiniPro"
        }
      />

      <section className="sp-main">
        <header className="sp-header">
          <div>
            <h1>{titleForTab(tab)}</h1>
            <p>{subtitleForTab(tab)}</p>
          </div>
          <div className="sp-header-actions">
            <TaskAlertsBell
              common={common}
              currentUserId={auth.user.id}
              canModerate={canManageOrganization}
              onOpenTask={openTask}
              onOpenTasks={() => openTasks(false)}
            />
            <UserMenu
              userName={auth.user.fullName}
              userEmail={auth.user.email}
              avatarUrl={auth.user.avatarUrl ?? null}
              role={selectedOrganization?.role ?? auth.user.platformRole}
              onOpenProfile={() => setTab("profile")}
              onLogout={() => {
                authStorage.clear();
                queryClient.clear();
              }}
            />
          </div>
        </header>

        <div className="sp-workspace">
          <PageLoadingHost>
            {tab === "dashboard" ? (
              <DashboardView
                userName={auth.user.fullName}
                common={common}
                currentUserId={auth.user.id}
                canModerate={canManageOrganization}
                notices={boardNotices}
                clients={allClients}
                companies={allCompanies}
                isLoading={notices.isLoading}
                isCreatingClient={createClient.isPending}
                isCreatingPolicy={createPolicy.isPending}
                error={notices.error?.message ?? clients.error?.message ?? null}
                setTab={setTab}
                onOpenTasks={openTasks}
                onOpenTask={openTask}
                onCreateClient={(body) => createClient.mutateAsync(body)}
                onCreatePolicy={(values) => createPolicy.mutateAsync(values)}
              />
            ) : null}
            {tab === "notices" ? (
              <NoticesView
                notices={allNotices}
                companies={allCompanies}
                isLoading={notices.isLoading}
                markingNoticeId={markNotified.isPending ? markNotified.variables ?? null : null}
                payingNoticeId={payNotice.isPending ? payNotice.variables?.noticeId ?? null : null}
                revertingNoticeId={revertNotice.isPending ? revertNotice.variables ?? null : null}
                archivingNoticeId={
                  archiveNotice.isPending
                    ? archiveNotice.variables ?? null
                    : unarchiveNotice.isPending
                      ? unarchiveNotice.variables ?? null
                      : null
                }
                error={notices.error?.message ?? null}
                noteApi={noticeNoteApi}
                common={common}
                onNotified={(id) => markNotified.mutate(id)}
                onNotifiedAsync={(id) => markNotified.mutateAsync(id)}
                onRevert={(id) => revertNotice.mutate(id)}
                onArchive={(id) => archiveNotice.mutate(id)}
                onUnarchive={(id) => unarchiveNotice.mutate(id)}
                onPay={(noticeId, months) => payNotice.mutateAsync({ noticeId, months })}
                onRenewPolicy={(policyId, policyNumber) => renewPolicyNumber.mutateAsync({ policyId, policyNumber })}
                onViewPolicy={(notice) => {
                  const policyId = notice.policies?.id;
                  const clientId = notice.policies?.clients?.id;
                  if (!policyId || !clientId) return;
                  setOpenPolicyId(policyId);
                  setClientDetailId(clientId);
                  setTab("clients");
                }}
              />
            ) : null}
            {tab === "tasks" ? (
              <TasksView
                key={tasksViewKey}
                initialTaskId={tasksOpenTaskId}
                common={common}
                currentUserId={auth.user.id}
                canModerate={canManageOrganization}
                initialArchived={tasksArchived}
                clients={allClients}
                policies={allPolicies}
                notify={notify}
              />
            ) : null}
            {tab === "clients" && !clientDetailId ? (
              <ClientsView
                common={common}
                isCreating={createClient.isPending}
                onOpenClient={(client) => {
                  setOpenPolicyId(null);
                  setClientDetailId(client.id);
                }}
                onCreate={(body) => createClient.mutateAsync(body)}
              />
            ) : null}
            {tab === "clients" && clientDetailId ? (
              <ClientDetailScreen
                client={allClients.find((item) => item.id === clientDetailId) ?? null}
                policies={allPolicies}
                common={common}
                currentUserId={auth.user.id}
                isSavingClient={updateClient.isPending}
                isDeletingClient={deleteClient.isPending}
                noteApi={noticeNoteApi}
                policyActions={policyActions}
                initialOpenPolicyId={openPolicyId}
                onBack={() => setClientDetailId(null)}
                onSaveClient={(patch) => updateClient.mutateAsync({ clientId: clientDetailId, patch })}
                onDeleteClient={() => deleteClient.mutateAsync(clientDetailId)}
              />
            ) : null}
            {tab === "policies" ? (
              <PoliciesView
                common={common}
                clients={allClients}
                companies={allCompanies}
                isCreating={createPolicy.isPending}
                isCreatingClient={createClient.isPending}
                onCreate={(values) => createPolicy.mutateAsync(values)}
                onCreateClient={(body) => createClient.mutateAsync(body)}
                onOpenPolicy={(policy) => {
                  if (!policy.clients?.id) return;
                  setOpenPolicyId(policy.id);
                  setClientDetailId(policy.clients.id);
                  setTab("clients");
                }}
              />
            ) : null}
            {tab === "companies" ? (
              <CompaniesView
                companies={allCompanies}
                policies={allPolicies}
                isLoading={companies.isLoading}
                isCreating={createCompany.isPending}
                error={companies.error?.message ?? null}
                onSubmit={async (event) => {
                  event.preventDefault();
                  const formElement = event.currentTarget;
                  await createCompany.mutateAsync(Object.fromEntries(new FormData(formElement)));
                  formElement.reset();
                }}
              />
            ) : null}
            {tab === "clubplaza" ? (
              <ClubplazaView
                common={common}
                currentUserId={auth.user.id}
                canManage={canManageOrganization}
                notify={notify}
              />
            ) : null}
            {tab === "gesti" ? (
              <GestiView
                userId={auth.user.id}
                userName={auth.user.fullName}
                organizationSlug={common.organizationSlug}
                canSeeUsage={canManageOrganization}
                onNavigate={setTab}
                onOpenRecord={openRecord}
              />
            ) : null}
            {tab === "team" && canManageOrganization ? (
              <TeamView
                currentUserId={auth.user.id}
                team={organizationTeam.data ?? NO_TEAM}
                isLoading={organizationTeam.isLoading}
                isAdding={createOrganizationTeamMember.isPending}
                isUpdating={
                  updateOrganizationTeamMember.isPending ||
                  changeOrganizationTeamMemberPassword.isPending ||
                  deactivateOrganizationTeamMember.isPending
                }
                error={
                  organizationTeam.error?.message ??
                  createOrganizationTeamMember.error?.message ??
                  updateOrganizationTeamMember.error?.message ??
                  changeOrganizationTeamMemberPassword.error?.message ??
                  deactivateOrganizationTeamMember.error?.message ??
                  null
                }
                onAddTeamMember={(payload) => createOrganizationTeamMember.mutateAsync(payload)}
                onUpdateTeamMember={(memberId, payload) => updateOrganizationTeamMember.mutateAsync({ memberId, body: payload })}
                onChangeTeamMemberPassword={(memberId, payload) =>
                  changeOrganizationTeamMemberPassword.mutateAsync({ memberId, body: payload })
                }
                onDeactivateTeamMember={(memberId, payload) =>
                  deactivateOrganizationTeamMember.mutateAsync({ memberId, body: payload })
                }
                onNotify={notify}
              />
            ) : null}
            {tab === "settings" && canManageOrganization ? (
              <SettingsView
                organization={organizationSettings.data}
                fallbackOrganization={selectedOrganization ?? null}
                isLoading={organizationSettings.isLoading}
                isSaving={updateOrganization.isPending}
                error={updateOrganization.error?.message ?? organizationSettings.error?.message ?? null}
                onUploadLogo={(payload) => uploadOrganizationLogo.mutateAsync(payload)}
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  updateOrganization.mutate({
                    displayName: String(form.get("displayName") ?? ""),
                    logoUrl: emptyToNull(form.get("logoUrl")),
                    // Los colores viajan normalizados (#rrggbb) o null: un hex inválido no se persiste.
                    primaryColor: normalizeHexColor(String(form.get("primaryColor") ?? "")),
                    secondaryColor: normalizeHexColor(String(form.get("secondaryColor") ?? "")),
                    supportEmail: emptyToNull(form.get("supportEmail")),
                    supportPhone: emptyToNull(form.get("supportPhone"))
                  });
                }}
              />
            ) : null}
            {tab === "profile" ? (
              <ProfileView
                userName={auth.user.fullName}
                userEmail={auth.user.email}
                avatarUrl={auth.user.avatarUrl ?? null}
                role={selectedOrganization?.role ?? auth.user.platformRole}
                isSavingProfile={updateProfile.isPending}
                isChangingPassword={changePassword.isPending}
                profileError={updateProfile.error?.message ?? null}
                passwordError={changePassword.error?.message ?? null}
                onUpdateProfile={(payload) => updateProfile.mutateAsync(payload)}
                onChangePassword={(payload) => changePassword.mutateAsync(payload)}
              />
            ) : null}
          </PageLoadingHost>
        </div>
      </section>
      <ToastViewport toasts={toasts} onDismiss={dismissToast} />
      {/* Va dentro de la rama autenticada a propósito: la instalación se ofrece
          después de iniciar sesión, no en el login. */}
      <InstallPrompt />
    </main>
  );
}

type NavIcon = ComponentType<{ size?: number }>;

function Sidebar({
  tab,
  setTab,
  urgentCount,
  canManageOrganization,
  organizationName
}: {
  tab: Tab;
  setTab: (tab: Tab) => void;
  urgentCount: number;
  canManageOrganization: boolean;
  organizationName: string;
}) {
  // Navegación principal: Compañías, Equipo y Configuración viven en el grupo
  // "Configuración" anclado al pie, no en la lista principal.
  const nav: Array<{ key: Tab; name: string; icon: NavIcon; count?: number }> = [
    { key: "dashboard" as const, name: "Dashboard", icon: LayoutDashboard },
    { key: "notices" as const, name: "Avisos", icon: CalendarDays, count: urgentCount },
    { key: "tasks" as const, name: "Tareas", icon: ListTodo },
    { key: "gesti" as const, name: "Gesti", icon: GestiNavIcon },
    { key: "policies" as const, name: "Pólizas", icon: FileText },
    { key: "clients" as const, name: "Asegurados", icon: Users },
    // Planilla de Club Plaza: la usan productores y asesores por igual.
    { key: "clubplaza" as const, name: "Club Plaza", icon: FileSpreadsheet }
  ];

  // Compañías queda disponible para todo el equipo; el resto pide rol productor.
  const settingsNav: Array<{ key: Tab; name: string; icon: NavIcon }> = [
    ...(canManageOrganization
      ? [
          { key: "settings" as const, name: "Más configuraciones", icon: Settings },
          { key: "team" as const, name: "Equipo", icon: Users }
        ]
      : []),
    { key: "companies" as const, name: "Compañías", icon: Building2 }
  ];
  const isSettingsTab = settingsNav.some((item) => item.key === tab);

  // En la barra inferior del celular entran cuatro destinos con holgura; con
  // siete había que deslizar de costado, y una barra que se desliza no avisa
  // que esconde algo. Los que sobran se agrupan detrás de "Más", que sí se ve.
  // En escritorio la barra es vertical y hay lugar para todos.
  // En el celular Gesti va en el centro de la barra: Dashboard, Avisos, Gesti,
  // Tareas y "Más".
  const isWideNav = useIsWideScreen(900);
  const mobilePrimaryKeys: Tab[] = ["dashboard", "notices", "gesti", "tasks"];
  const mobilePrimaryNav = mobilePrimaryKeys.flatMap((key) => nav.filter((item) => item.key === key));
  const primaryNav = isWideNav ? nav : mobilePrimaryNav;
  const overflowNav = isWideNav
    ? settingsNav
    : [...nav.filter((item) => !mobilePrimaryKeys.includes(item.key)), ...settingsNav];
  const overflowLabel = isWideNav ? "Configuración" : "Más";
  const isOverflowActive = overflowNav.some((item) => item.key === tab);

  // El grupo se abre hacia arriba como panel flotante: se cierra al elegir una
  // opción, al tocar fuera o con Escape.
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const settingsGroupRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isSettingsOpen) return;

    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (settingsGroupRef.current?.contains(event.target as Node)) return;
      setIsSettingsOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIsSettingsOpen(false);
    };

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [isSettingsOpen]);

  // En escritorio el sidebar es un riel de íconos que se expande sobre el
  // contenido al pasar el mouse (ver "Sidebar riel" en globals.css). Mientras
  // el menú de Configuración está abierto queda fijo expandido: si se cerrara
  // al salir el puntero, el menú quedaría flotando sobre un riel angosto.
  return (
      <aside className={isSettingsOpen ? "sp-sidebar is-pinned" : "sp-sidebar"}>
        <div className="sp-logo sp-brand">
          <BrandMark className="sp-brand-mark" size={30} />
          <div className="sp-brand-copy">
            <strong>{organizationName}</strong>
            <span>Productor asesor de seguros</span>
          </div>
        </div>
        <nav className="sp-nav" aria-label="Navegación principal">
          <p>Principal</p>
          {primaryNav.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                className={[tab === item.key ? "active" : "", item.key === "gesti" ? "sp-nav-gesti" : ""]
                  .filter(Boolean)
                  .join(" ")}
                type="button"
                title={item.name}
                onClick={() => setTab(item.key)}
              >
                <Icon size={20} />
                <span>{item.name}</span>
                {"count" in item && typeof item.count === "number" && item.count > 0 ? (
                  <b aria-label={`${item.count} pendientes`}>{item.count > 99 ? "99+" : item.count}</b>
                ) : null}
              </button>
            );
          })}
        </nav>
        <div className="sp-nav-group" ref={settingsGroupRef}>
          {isSettingsOpen ? (
            <div className="sp-nav-sub" role="menu" aria-label={overflowLabel}>
              {overflowNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.key}
                    className={tab === item.key ? "active" : ""}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setTab(item.key);
                      setIsSettingsOpen(false);
                    }}
                  >
                    <Icon size={17} />
                    <span>{item.name}</span>
                    {"count" in item && typeof item.count === "number" && item.count > 0 ? (
                      <b>{item.count}</b>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}
          <button
            className={isOverflowActive ? "sp-nav-group-trigger active" : "sp-nav-group-trigger"}
            type="button"
            aria-expanded={isSettingsOpen}
            aria-haspopup="menu"
            onClick={() => setIsSettingsOpen((open) => !open)}
          >
            {isWideNav ? <Settings size={20} /> : <MoreHorizontal size={20} />}
            <span>{overflowLabel}</span>
            <ChevronDown className="sp-nav-group-caret" size={16} aria-hidden="true" />
          </button>
        </div>
      </aside>
  );
}

// Gesti en la navegación: la carita de la mascota en lugar de un ícono de
// línea. Recibe `size` como los íconos de lucide para entrar en la misma lista.
function GestiNavIcon({ size = 20 }: { size?: number }) {
  return (
    <Image
      className="sp-nav-gesti-avatar"
      src="/gesti/gesti-avatar.webp"
      alt=""
      width={size}
      height={size}
    />
  );
}

function UserMenu({
  userName,
  userEmail,
  avatarUrl,
  role,
  onOpenProfile,
  onLogout
}: {
  userName: string;
  userEmail: string;
  avatarUrl: string | null;
  role: string;
  onOpenProfile: () => void;
  onLogout: () => void;
}) {
  const [isMenuVisible, setIsMenuVisible] = useState(false);
  const [isMenuClosing, setIsMenuClosing] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const closeMenu = useCallback(() => {
    if (!isMenuVisible) return;
    const closeMs = readTransitionMs("--dropdown-close-dur", 150);
    setIsMenuClosing(true);
    window.clearTimeout(closeTimerRef.current ?? undefined);
    closeTimerRef.current = window.setTimeout(() => {
      setIsMenuVisible(false);
      setIsMenuClosing(false);
    }, closeMs);
  }, [isMenuVisible]);

  const openMenu = useCallback(() => {
    window.clearTimeout(closeTimerRef.current ?? undefined);
    setIsMenuVisible(true);
    setIsMenuClosing(false);
  }, []);

  useEffect(() => {
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeMenu();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.clearTimeout(closeTimerRef.current ?? undefined);
    };
  }, [closeMenu]);

  return (
    <div className="sp-user-menu" ref={menuRef}>
      <button
        className="sp-user-trigger"
        type="button"
        aria-haspopup="menu"
        aria-expanded={isMenuVisible}
        onClick={() => (isMenuVisible ? closeMenu() : openMenu())}
      >
        <Avatar name={userName || userEmail} avatarUrl={avatarUrl} />
        <span>
          <strong>{userName || userEmail}</strong>
          <em>{roleLabel(role)}</em>
        </span>
        <ChevronDown size={15} />
      </button>
      {isMenuVisible ? (
        <div
          className={`sp-user-dropdown t-dropdown ${isMenuClosing ? "is-closing" : "is-open"}`}
          data-origin="top-right"
          role="menu"
        >
          <button
            type="button"
            onClick={() => {
              closeMenu();
              onOpenProfile();
            }}
          >
            <User size={15} />
            Perfil
          </button>
          <button type="button" onClick={onLogout}>
            <LogOut size={15} />
            Cerrar sesión
          </button>
        </div>
      ) : null}
    </div>
  );
}


function titleForTab(tab: Tab) {
  const labels: Record<Tab, string> = {
    dashboard: "Dashboard",
    notices: "Avisos",
    tasks: "Tareas",
    clients: "Asegurados",
    policies: "Pólizas",
    companies: "Compañías",
    clubplaza: "Club Plaza",
    gesti: "Gesti",
    team: "Equipo",
    settings: "Configuración",
    profile: "Perfil"
  };
  return labels[tab];
}

function subtitleForTab(tab: Tab) {
  const labels: Record<Tab, string> = {
    dashboard: "Resumen de tu cartera y próximos vencimientos",
    notices: "Avisá los vencimientos y registrá los pagos",
    tasks: "Seguí el trabajo del equipo por etapa, de pendiente a aprobada",
    clients: "Tu cartera de asegurados y sus datos de contacto",
    policies: "Pólizas activas de la organización",
    companies: "Compañías aseguradoras con las que trabajás",
    clubplaza: "Carga masiva de jugadores hacia Club Plaza",
    gesti: "Tu asistente de seguros con IA",
    team: "Personas con acceso a esta organización",
    settings: "Marca, colores y datos de tu organización",
    profile: "Tus datos personales y contraseña"
  };
  return labels[tab];
}
