import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import {
  AlertTriangle,
  Database,
  MessageSquare,
  PackagePlus,
  PackageSearch,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ReceiptText,
  RotateCcw,
  ShoppingBasket,
  Trash2,
} from 'lucide-react';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Separator } from '../components/ui/separator';
import { ZenitImportDialog } from '../components/Zenit/ZenitImportDialog';
import { hasValidZenitInventory } from '../lib/zenit-api';
import { showInventoryAlert } from '../lib/zenit-alerts';
import {
  ZenitChatWorkspace,
  type ZenitChatMessage,
} from '../components/Zenit/ZenitChatWorkspace';
import { ZenitProductSearch } from '../components/Zenit/ZenitProductSearch';
import { ZenitSuggestionsPage } from '../components/Zenit/ZenitSuggestionsPage';
import { ZenitQuotesPage } from '../components/Zenit/ZenitQuotesPage';
import { decideZenitQuote, updateZenitPlanning, type ZenitQuote } from '../lib/zenit-planning';
import { ZenitToasts, type ZenitToastItem } from '../components/Zenit/ZenitToasts';
import { InventoryTable } from '../components/Zenit/InventoryTable';
import { paginateItems, ZenitPagination } from '../components/Zenit/ZenitPagination';
import {
  getVisibleZenitProducts,
  type ZenitProductFilter,
} from '../components/Zenit/zenit-product-filters';
import {
  approveZenitOrder,
  getZenitAgentStatus,
  getZenitStartupError,
  getZenitState,
  loadZenitCanonicalDataset,
  rejectZenitOrder,
  sendZenitAgentMessage,
  uploadZenitDataset,
  type ZenitAgentStatus,
  type ZenitState,
} from '../lib/zenit-api';
import './ZenitPage.css';
import { getChatSuggestionIds, getPendingSuggestions, getSuggestionPage } from '../components/Zenit/zenit-suggestions';

const FECHA_DEMO = '2026-10-22';
const CHAT_SESSIONS_KEY = 'zenit-chat-sessions-v1';
const MIN_THINKING_MS = 850;
type ZenitScreen = 'chat' | 'inventory' | 'suggestions' | 'quotes';

interface ZenitQueuedMessage {
  id: number;
  sessionId: string;
  text: string;
}

interface ZenitChatSession {
  id: string;
  title: string;
  messages: ZenitChatMessage[];
}

function loadStoredSessions(): ZenitChatSession[] {
  try {
    const raw = window.localStorage.getItem(CHAT_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ZenitChatSession[]) : [];
  } catch {
    return [];
  }
}

const SCREEN_COPY: Record<ZenitScreen, { title: string; subtitle: string }> = {
  chat: {
    title: 'Asistente de inventario',
    subtitle: 'Consulta existencias, predicciones de desabasto y sugerencias de reabasto.',
  },
  inventory: {
    title: 'Inventario',
    subtitle: 'Catálogo activo, existencias, precios de compra y riesgo TFT.',
  },
  suggestions: {
    title: 'Sugerencias de reabasto',
    subtitle: 'Revisión y aprobación individual con cobertura estimada.',
  },
  quotes: {
    title: 'Cotizaciones',
    subtitle: 'Estimación de compras y presupuestos en MXN.',
  },
};

function getErrorMessage(error: unknown): string {
  if (error instanceof TypeError) {
    return 'No se pudo conectar con la API local de ZENIT. Comprueba el arranque de la aplicación y las dependencias preparadas.';
  }
  return error instanceof Error ? error.message : 'Ocurrió un error inesperado.';
}

function LoadingState() {
  return (
    <Card className="border-border/80 bg-card/60">
      <CardContent className="flex min-h-32 flex-col justify-center gap-3 py-6" role="status" aria-busy="true">
        <div className="zenit-loading-line" />
        <span className="text-sm text-muted-foreground">Consultando el inventario local…</span>
      </CardContent>
    </Card>
  );
}

export function ZenitPage() {
  const fileInput = useRef<HTMLInputElement>(null);
  const contentElement = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<ZenitState | null>(null);
  const [planningBusy, setPlanningBusy] = useState(false);
  const [dateCutoff, setDateCutoff] = useState(FECHA_DEMO);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [importMode, setImportMode] = useState<'crear' | 'sumar'>('crear');
  const [approvingOrderId, setApprovingOrderId] = useState<number | null>(null);
  const [rejectingOrderId, setRejectingOrderId] = useState<number | null>(null);
  const [decidingQuoteId, setDecidingQuoteId] = useState<number | null>(null);
  const [quoteReviewMessage, setQuoteReviewMessage] = useState('');
  const [toasts, setToasts] = useState<ZenitToastItem[]>([]);
  const [productFilter, setProductFilter] = useState<ZenitProductFilter>('all');
  const [sortByRisk, setSortByRisk] = useState(false);
  const [selectedProductName, setSelectedProductName] = useState<string | null>(null);
  const [activeScreen, setActiveScreen] = useState<ZenitScreen>('chat');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inventoryPage, setInventoryPage] = useState(1);
  const [suggestionsPage, setSuggestionsPage] = useState(1);
  const [highlightedOrderIds, setHighlightedOrderIds] = useState<number[]>([]);
  const [agentStatus, setAgentStatus] = useState<ZenitAgentStatus | null>(null);
  const [selectedModel, setSelectedModel] = useState('');
  const [sendingChat, setSendingChat] = useState(false);
  const [streamingMessageId, setStreamingMessageId] = useState<number | null>(null);
  const [queuedMessages, setQueuedMessages] = useState<ZenitQueuedMessage[]>([]);
  const [sessions, setSessions] = useState<ZenitChatSession[]>(() => loadStoredSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const initial = loadStoredSessions();
    return initial[0]?.id ?? null;
  });
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const processingQueueRef = useRef(false);
  const nextChatId = useRef(Date.now());
  const nextToastId = useRef(1);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );
  const chatMessages = useMemo(() => {
    const messages = activeSession?.messages ?? [];
    if (!state) return messages;
    const pendingIds = new Set(getPendingSuggestions(state).map((p) => p.order.id));
    return messages.map((message) => ({
      ...message,
      pendingOrders: message.pendingOrders?.filter((o) => pendingIds.has(o.id)),
    }));
  }, [activeSession, state]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_SESSIONS_KEY, JSON.stringify(sessions));
    } catch {
      // Ignore storage quota errors.
    }
  }, [sessions]);

  const pushToast = useCallback(
    (
      message: string,
      tone: 'error' | 'warning' = 'error',
      action?: { label: string; onAction: () => void },
    ) => {
      const id = nextToastId.current++;
      setToasts((current) => [
        ...current.filter((item) => item.message !== message),
        {
          id,
          message,
          tone,
          actionLabel: action?.label,
          onAction: action?.onAction,
        },
      ]);
    },
    [],
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const refreshAgentStatus = useCallback(
    async (model?: string) => {
      try {
        const status = await getZenitAgentStatus(model);
        setAgentStatus(status);
        if (status.modelo_activo) {
          setSelectedModel((current) => current || status.modelo_activo || '');
        } else {
          pushToast(
            status.detalle || 'El asistente local no tiene un modelo listo en Ollama.',
            'warning',
          );
        }
      } catch {
        setAgentStatus({
          ollama_disponible: false,
          url: 'http://127.0.0.1:11434',
          modelos: [],
          modelo_activo: null,
          detalle: 'No se pudo conectar con el servicio del asistente.',
        });
        pushToast('No se pudo verificar la conexión con el asistente local.', 'warning');
      }
    },
    [pushToast],
  );

  const refreshState = useCallback(async () => {
    setLoading(true);
    try {
      const startupError = await getZenitStartupError();
      if (startupError) throw new Error(startupError);
      let currentState = await getZenitState();
      if (!currentState.datos_cargados) {
        await loadZenitCanonicalDataset();
        currentState = await getZenitState();
      }
      setState(currentState);
    } catch (requestError) {
      pushToast(getErrorMessage(requestError), 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void refreshState();
    void refreshAgentStatus();
  }, [refreshState, refreshAgentStatus]);

  const runSingleChatTurn = useCallback(
    async (sessionId: string, messageText: string) => {
      const existingSession = sessionsRef.current.find((s) => s.id === sessionId);
      const historyPayload = (existingSession?.messages ?? []).map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));
      const userMessage: ZenitChatMessage = {
        id: nextChatId.current++,
        role: 'user',
        content: messageText,
      };
      const shortTitle = messageText.length > 34 ? `${messageText.slice(0, 34)}…` : messageText;

      setSessions((current) => {
        const exists = current.some((s) => s.id === sessionId);
        if (!exists) {
          return [{ id: sessionId, title: shortTitle, messages: [userMessage] }, ...current];
        }
        return current.map((s) =>
          s.id === sessionId ? { ...s, messages: [...s.messages, userMessage] } : s,
        );
      });
      setSendingChat(true);

      try {
        const [reply] = await Promise.all([
          sendZenitAgentMessage({
            mensaje: messageText,
            historial: historyPayload,
            modelo: selectedModel || agentStatus?.modelo_activo || undefined,
            fecha_corte: dateCutoff,
          }),
          new Promise<void>((resolve) => {
            window.setTimeout(resolve, MIN_THINKING_MS);
          }),
        ]);
        if (reply.estado_actualizado) {
          setState(reply.estado_actualizado);
        }
        if (reply.herramientas_usadas.some((tool) => tool.nombre === 'cotizar_productos' || tool.nombre === 'consultar_presupuesto_reabasto')) {
          setQuoteReviewMessage('');
        }
        if (reply.registro_inventario) {
          void showInventoryAlert(reply.registro_inventario.exito, reply.respuesta, undefined, reply.registro_inventario.duplicado);
        }
        const mentionedIds = getChatSuggestionIds(reply);
        if (reply.herramientas_usadas.length > 0) {
          setHighlightedOrderIds(mentionedIds);
          setSuggestionsPage(1);
        }
        const assistantMessageId = nextChatId.current++;
        const assistantMessage: ZenitChatMessage = {
          id: assistantMessageId,
          role: 'assistant',
          content: reply.respuesta,
          model: reply.modelo,
          sources: reply.fuentes,
          tools: reply.herramientas_usadas,
          alerts: reply.alertas.length > 0 && (reply.mostrar_alertas ?? reply.herramientas_usadas.some(
            (t) => (
              t.nombre === 'ejecutar_prediccion_tft'
              || t.nombre === 'consultar_resumen_inventario'
              || t.nombre === 'listar_productos_por_filtro'
            ),
          ))
            ? reply.alertas
            : undefined,
          pendingOrders: mentionedIds.length > 0
            ? reply.ordenes_pendientes.filter((o) => mentionedIds.includes(o.id))
            : undefined,
        };
        setStreamingMessageId(assistantMessageId);
        setSessions((current) =>
          current.map((s) =>
            s.id === sessionId ? { ...s, messages: [...s.messages, assistantMessage] } : s,
          ),
        );
      } catch (requestError) {
        void showInventoryAlert(false, getErrorMessage(requestError));
      } finally {
        processingQueueRef.current = false;
        setSendingChat(false);
      }
    },
    [agentStatus?.modelo_activo, dateCutoff, selectedModel],
  );

  useEffect(() => {
    if (sendingChat || processingQueueRef.current || queuedMessages.length === 0) {
      return;
    }
    const nextItem = queuedMessages[0];
    if (!nextItem) return;
    processingQueueRef.current = true;
    setQueuedMessages((current) => current.slice(1));
    void runSingleChatTurn(nextItem.sessionId, nextItem.text);
  }, [queuedMessages, runSingleChatTurn, sendingChat]);

  const handleSendChat = (messageText: string) => {
    const sessionId = activeSessionId ?? `chat-${Date.now()}`;
    if (!activeSessionId) {
      setActiveSessionId(sessionId);
    }
    setQueuedMessages((current) => [
      ...current,
      { id: nextChatId.current++, sessionId, text: messageText },
    ]);
  };

  const handleRemoveQueuedMessage = (id: number) => {
    setQueuedMessages((current) => current.filter((item) => item.id !== id));
  };

  const handleNewChat = () => {
    setActiveSessionId(null);
    setActiveScreen('chat');
  };

  const handleSelectSession = (sessionId: string) => {
    setActiveSessionId(sessionId);
    setActiveScreen('chat');
  };

  const handleDeleteSession = (sessionId: string) => {
    setSessions((current) => {
      const remaining = current.filter((s) => s.id !== sessionId);
      if (activeSessionId === sessionId) {
        setActiveSessionId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
  };

  useEffect(() => {
    contentElement.current?.scrollTo({ top: 0 });
  }, [activeScreen]);

  const handleUpload = async (file?: File) => {
    if (!file) return;
    setUploading(true);
    try {
      await uploadZenitDataset(file);
      setState(await getZenitState());
      setProductFilter('all');
      setSortByRisk(false);
      setSelectedProductName(null);
      setInventoryPage(1);
      setSuggestionsPage(1);
    } catch (requestError) {
      pushToast(getErrorMessage(requestError), 'error');
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const handleLoadDataset = async () => {
    if (!isTauri()) {
      fileInput.current?.click();
      return;
    }

    setUploading(true);
    try {
      await loadZenitCanonicalDataset();
      setState(await getZenitState());
      setProductFilter('all');
      setSortByRisk(false);
      setSelectedProductName(null);
      setInventoryPage(1);
      setSuggestionsPage(1);
    } catch (requestError) {
      pushToast(getErrorMessage(requestError), 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleApprove = async (orderId: number) => {
    setApprovingOrderId(orderId);
    try {
      await approveZenitOrder(orderId);
      setState(await getZenitState());
    } catch (requestError) {
      pushToast(getErrorMessage(requestError), 'error');
    } finally {
      setApprovingOrderId(null);
    }
  };

  const handleReject = async (orderId: number) => {
    setRejectingOrderId(orderId);
    try {
      await rejectZenitOrder(orderId);
      setState(await getZenitState());
    } catch (requestError) {
      pushToast(getErrorMessage(requestError), 'error');
    } finally {
      setRejectingOrderId(null);
    }
  };

  const refreshPlanning = async () => {
    setPlanningBusy(true);
    try {
      setState(await updateZenitPlanning());
      setSuggestionsPage(1);
    } catch (e) {
      pushToast(getErrorMessage(e), 'error');
    } finally {
      setPlanningBusy(false);
    }
  };

  const handleDecideQuote = async (id: number, decision: 'aprobada' | 'rechazada') => {
    setDecidingQuoteId(id);
    setQuoteReviewMessage('');
    try {
      const result = await decideZenitQuote(id, decision);
      setState(result.estado);
      setQuoteReviewMessage(`Cotización ${result.cotizacion.folio ?? ''} ${decision === 'aprobada' ? 'aceptada' : 'rechazada'}. La decisión quedó guardada.`);
    } catch (error) {
      pushToast(getErrorMessage(error), 'error');
    } finally {
      setDecidingQuoteId(null);
    }
  };

  const handleQuoteSaved = (quote: ZenitQuote) => {
    if (!quote.id) return;
    setState((current) => current ? {
      ...current,
      cotizaciones_pendientes: [
        quote,
        ...(current.cotizaciones_pendientes ?? []).filter((item) => item.id !== quote.id),
      ],
    } : current);
    setQuoteReviewMessage(`Cotización ${quote.folio ?? ''} guardada. Revísala para aceptarla o rechazarla.`);
    handleOpenSuggestions();
  };

  const products = state?.productos ?? [];
  const pendingSuggestions = getPendingSuggestions(state);
  const pendingQuoteCount = state?.cotizaciones_pendientes?.length ?? 0;
  const mentionedPendingCount = pendingSuggestions.filter((p) => highlightedOrderIds.includes(p.order.id)).length;
  const handleOpenSuggestions = (orderId?: number) => {
    const ids = orderId === undefined ? highlightedOrderIds : [orderId];
    if (orderId !== undefined) setHighlightedOrderIds(ids);
    setSuggestionsPage(orderId === undefined ? 1 : getSuggestionPage(state, orderId, ids));
    setActiveScreen('suggestions');
  };

  const hasValidProductSet = hasValidZenitInventory(state);
  const hasPrediction = Boolean(
    hasValidProductSet
      && state?.inferencia
      && products.some(
        (product) => product.probabilidad !== null && product.en_desabasto !== null,
      ),
  );

  const visibleProducts = useMemo(
    () => getVisibleZenitProducts(products, {
      filter: productFilter,
      sortByRisk,
      selectedProductName,
    }),
    [products, productFilter, selectedProductName, sortByRisk],
  );
  const paginatedProducts = paginateItems(visibleProducts, inventoryPage);
  const productViewLabel: Record<ZenitProductFilter, string> = {
    all: 'Todos los productos',
    strategic: 'Productos estratégicos',
    risk: 'Riesgo TFT ≥ 50%',
    'out-of-stock': 'Productos sin existencia',
    pending: 'Sugerencias pendientes',
    search: selectedProductName ?? 'Producto seleccionado',
  };

  const handleFilterChange = (filter: Exclude<ZenitProductFilter, 'search'>) => {
    setProductFilter(filter);
    setSelectedProductName(null);
    setSortByRisk(filter === 'risk');
    setInventoryPage(1);
    setActiveScreen('inventory');
  };

  const handleProductSelect = (productName: string | null) => {
    setSelectedProductName(productName);
    setInventoryPage(1);
    if (productName) {
      setProductFilter('search');
      setSortByRisk(false);
      setActiveScreen('inventory');
    } else {
      setProductFilter((current) => (current === 'search' ? 'all' : current));
    }
  };

  return (
    <>
      <main className="zenit-page dark">
        <a className="zenit-skip-link" href="#zenit-main-content">
          Saltar al contenido principal
        </a>
        <div className={`zenit-shell${sidebarOpen ? '' : ' is-sidebar-collapsed'}`}>
          <input
            ref={fileInput}
            id="zenit-csv"
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            aria-hidden="true"
            tabIndex={-1}
            onChange={(event) => void handleUpload(event.currentTarget.files?.[0])}
            disabled={uploading}
          />

          <aside
            className="zenit-sidebar"
            aria-label="Navegación principal"
            aria-hidden={!sidebarOpen}
          >
            <div className="zenit-brand-row">
              <div className="zenit-brand" aria-label="ZENIT">
                <span className="zenit-brand-mark">
                  <Database aria-hidden="true" size={17} />
                </span>
                <span className="zenit-brand-copy">
                  <strong>ZENIT</strong>
                  <span>Gestión de inventario</span>
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Cerrar barra lateral"
                title="Ocultar barra lateral"
                onClick={() => setSidebarOpen(false)}
              >
                <PanelLeftClose aria-hidden="true" size={16} />
              </Button>
            </div>

            <nav className="zenit-nav" aria-label="Pantallas">
              <Button
                type="button"
                className="mb-3 w-full justify-center gap-2 shadow-xs"
                onClick={handleNewChat}
              >
                <Plus aria-hidden="true" size={16} />
                Nueva consulta
              </Button>

              {sessions.length > 0 && (
                <div className="zenit-chat-history">
                  <p className="zenit-nav-label">Conversaciones</p>
                  <ul className="zenit-chat-history-list">
                    {sessions.map((session) => {
                      const isActive = activeScreen === 'chat' && activeSessionId === session.id;
                      return (
                        <li key={session.id} className={`zenit-chat-history-item${isActive ? ' is-active' : ''}`}>
                          <button
                            type="button"
                            className="zenit-chat-history-btn"
                            onClick={() => handleSelectSession(session.id)}
                            title={session.title}
                          >
                            <MessageSquare aria-hidden="true" size={14} />
                            <span>{session.title}</span>
                          </button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className="zenit-chat-history-delete mr-1 size-6 text-muted-foreground hover:text-destructive"
                            aria-label={`Eliminar conversación ${session.title}`}
                            onClick={() => handleDeleteSession(session.id)}
                          >
                            <Trash2 aria-hidden="true" size={13} />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  <Separator className="mt-2.5 opacity-60" />
                </div>
              )}

              <div className="zenit-nav-section">
                <p className="zenit-nav-label">Menú</p>
                <button
                  type="button"
                  className="zenit-nav-link"
                  aria-current={activeScreen === 'inventory' ? 'page' : undefined}
                  onClick={() => setActiveScreen('inventory')}
                >
                  <PackageSearch aria-hidden="true" size={16} />
                  <span>Inventario</span>
                  <Badge variant="secondary" className="ml-auto font-mono text-[11px] tabular-nums">
                    {products.length}
                  </Badge>
                </button>
                <button
                  type="button"
                  className="zenit-nav-link"
                  aria-current={activeScreen === 'suggestions' ? 'page' : undefined}
                  onClick={() => handleOpenSuggestions()}
                >
                  <ShoppingBasket aria-hidden="true" size={16} />
                  <span>Sugerencias</span>
                  {pendingSuggestions.length + pendingQuoteCount > 0 && (
                    <Badge
                      variant={mentionedPendingCount > 0 ? 'default' : 'destructive'}
                      className="ml-auto font-mono text-[11px] tabular-nums"
                      aria-label={`${pendingSuggestions.length + pendingQuoteCount} pendientes; ${mentionedPendingCount} mencionadas en el chat`}
                    >
                      {pendingSuggestions.length + pendingQuoteCount}
                    </Badge>
                  )}
                </button>
                <button
                  type="button"
                  className="zenit-nav-link"
                  aria-current={activeScreen === 'quotes' ? 'page' : undefined}
                  onClick={() => setActiveScreen('quotes')}
                >
                  <ReceiptText aria-hidden="true" size={16} />
                  <span>Cotizaciones</span>
                </button>
              </div>
            </nav>
          </aside>

          <div className="zenit-main">
            <header className="zenit-header">
              <div className="zenit-header-left">
                {!sidebarOpen && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Abrir barra lateral"
                    title="Mostrar barra lateral"
                    onClick={() => setSidebarOpen(true)}
                  >
                    <PanelLeftOpen aria-hidden="true" size={16} />
                  </Button>
                )}
                <div className="zenit-header-copy">
                  <h1 className="zenit-title">{SCREEN_COPY[activeScreen].title}</h1>
                  <p className="zenit-lead">{SCREEN_COPY[activeScreen].subtitle}</p>
                </div>
              </div>
              {!sidebarOpen && activeScreen === 'chat' && (
                <Button type="button" variant="outline" size="sm" onClick={handleNewChat}>
                  <Plus aria-hidden="true" size={15} />
                  Nueva consulta
                </Button>
              )}
            </header>

            <div
              ref={contentElement}
              className={`zenit-content${activeScreen === 'chat' ? ' is-chat' : ''}`}
              id="zenit-main-content"
              tabIndex={-1}
            >
              <ZenitToasts toasts={toasts} onDismiss={dismissToast} />

              {activeScreen === 'chat' && (
                <ZenitChatWorkspace
                  messages={chatMessages}
                  queuedMessages={queuedMessages.filter((item) => item.sessionId === activeSessionId)}
                  streamingMessageId={streamingMessageId}
                  onStreamComplete={() => setStreamingMessageId(null)}
                  agentStatus={agentStatus}
                  selectedModel={selectedModel}
                  dateCutoff={dateCutoff}
                  sending={sendingChat}
                  approvingOrderId={approvingOrderId}
                  onSelectModel={setSelectedModel}
                  onDateCutoffChange={setDateCutoff}
                  onSendMessage={handleSendChat}
                  onRemoveQueuedMessage={handleRemoveQueuedMessage}
                  onApproveOrder={(orderId) => void handleApprove(orderId)}
                  onOpenInventoryAlerts={() => handleFilterChange('risk')}
                  onOpenSuggestions={handleOpenSuggestions}
                />
              )}

              {activeScreen === 'quotes' && <ZenitQuotesPage products={products} onSaved={handleQuoteSaved} />}

              {activeScreen === 'inventory' && (
                <section className="zenit-inventory-section" aria-labelledby="zenit-inventory-title">
                  <h2 id="zenit-inventory-title" className="sr-only">
                    Inventario de productos
                  </h2>

                  <Card size="sm" className="mb-4 border-border/80 bg-card/70 shadow-xs">
                    <CardContent className="flex flex-col gap-3.5 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="w-full sm:max-w-xs">
                          <ZenitProductSearch
                            state={state}
                            hasValidDataset={hasValidProductSet}
                            onProductSelect={handleProductSelect}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            disabled={products.length === 0}
                            onClick={() => {
                              setImportMode('sumar');
                              setShowImport(true);
                            }}
                          >
                            <Plus size={15} />
                            Sumar existencias
                          </Button>
                          <Button
                            type="button"
                            onClick={() => {
                              setImportMode('crear');
                              setShowImport(true);
                            }}
                          >
                            <PackagePlus size={15} />
                            Registrar medicamentos
                          </Button>
                        </div>
                      </div>

                      {hasValidProductSet && (
                        <>
                          <Separator className="opacity-60" />
                          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filtrar productos">
                            {([
                              ['all', 'Todos'],
                              ['strategic', 'Estratégicos'],
                              ['risk', 'Riesgo ≥ 50%'],
                              ['out-of-stock', 'Sin existencia'],
                              ['pending', 'Pendientes'],
                            ] as const).map(([filter, label]) => {
                              const active = productFilter === filter;
                              return (
                                <Button
                                  key={filter}
                                  type="button"
                                  variant={active ? 'default' : 'outline'}
                                  size="sm"
                                  aria-pressed={active}
                                  onClick={() => handleFilterChange(filter)}
                                >
                                  {label}
                                </Button>
                              );
                            })}
                            {sortByRisk && (
                              <Badge variant="secondary" className="text-xs">
                                Riesgo descendente
                              </Badge>
                            )}
                            {productFilter !== 'all' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => handleFilterChange('all')}
                              >
                                <RotateCcw size={13} />
                                Restablecer
                              </Button>
                            )}
                            <span className="ml-auto text-xs font-medium text-muted-foreground tabular-nums" aria-live="polite">
                              {productViewLabel[productFilter]} · <strong className="text-foreground">{visibleProducts.length}</strong> de {products.length}
                            </span>
                          </div>
                        </>
                      )}
                    </CardContent>
                  </Card>

                  {loading && !state ? (
                    <LoadingState />
                  ) : !hasValidProductSet ? (
                    <Card className="border-border/80 bg-card/70">
                      <CardContent className="flex flex-wrap items-center justify-between gap-4 py-6" aria-labelledby="zenit-inventory-empty-title">
                        <div className="flex items-start gap-3.5">
                          <span className="zenit-brand-mark mt-0.5">
                            <Database aria-hidden="true" size={18} />
                          </span>
                          <div>
                            <h3 id="zenit-inventory-empty-title" className="text-base font-semibold text-foreground">
                              Carga el dataset canónico
                            </h3>
                            <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                              Carga el historial de demostración o usa Registrar medicamentos para iniciar tu inventario.
                            </p>
                          </div>
                        </div>
                        <Button type="button" onClick={() => void handleLoadDataset()}>
                          Cargar dataset
                        </Button>
                      </CardContent>
                    </Card>
                  ) : (
                    <>
                      {!hasPrediction && (
                        <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
                          <AlertTriangle aria-hidden="true" size={15} className="shrink-0 text-amber-400" />
                          <span>Sin predicción TFT activa. Pídele al Agente ZENIT que ejecute la predicción para ver probabilidades de riesgo.</span>
                        </div>
                      )}
                      <Card className="overflow-hidden border-border/80 bg-card/75 py-0 shadow-sm">
                        <InventoryTable
                          products={paginatedProducts.items}
                          stockDate={state?.fecha_existencia ?? null}
                          approvingOrderId={approvingOrderId}
                          actionsDisabled={uploading || loading}
                          onApprove={(orderId) => void handleApprove(orderId)}
                        />
                      </Card>
                      <ZenitPagination
                        label="productos"
                        page={paginatedProducts.page}
                        totalItems={visibleProducts.length}
                        onPageChange={setInventoryPage}
                      />
                    </>
                  )}
                </section>
              )}

              {activeScreen === 'suggestions' && (
                <ZenitSuggestionsPage
                  state={state}
                  busy={loading || uploading || planningBusy}
                  onRefreshPlanning={() => void refreshPlanning()}
                  approvingOrderId={approvingOrderId}
                  rejectingOrderId={rejectingOrderId}
                  page={suggestionsPage}
                  onPageChange={setSuggestionsPage}
                  onApprove={(orderId) => void handleApprove(orderId)}
                  onReject={(orderId) => void handleReject(orderId)}
                  highlightedOrderIds={highlightedOrderIds}
                  onDecideQuote={(id, decision) => void handleDecideQuote(id, decision)}
                  decidingQuoteId={decidingQuoteId}
                  quoteReviewMessage={quoteReviewMessage}
                />
              )}
            </div>
          </div>
        </div>
      </main>
      {showImport && (
        <ZenitImportDialog
          mode={importMode}
          products={products}
          onClose={() => setShowImport(false)}
          onApplied={(nextState, summary) => {
            setState(nextState);
            setInventoryPage(1);
            setProductFilter('all');
            setSelectedProductName(null);
            setSortByRisk(false);
            setActiveScreen('inventory');
            const sessionId = activeSessionId;
            if (sessionId) {
              setSessions((current) =>
                current.map((s) =>
                  s.id === sessionId
                    ? {
                        ...s,
                        messages: [
                          ...s.messages,
                          { id: nextChatId.current++, role: 'assistant' as const, content: summary },
                        ],
                      }
                    : s,
                ),
              );
            }
          }}
        />
      )}
    </>
  );
}
