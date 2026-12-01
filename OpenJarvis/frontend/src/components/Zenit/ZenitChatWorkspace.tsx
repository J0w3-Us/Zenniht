import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowRight, ArrowUpRight, Bot, Check, CheckCircle2, Clock, Copy, Send, Sparkles, X } from 'lucide-react';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '../ui/card';
import type {
  ZenitAgentOrderSummary,
  ZenitAgentStatus,
  ZenitAgentToolUse,
  ZenitProduct,
} from '../../lib/zenit-api';
import './ZenitChatWorkspace.css';

export interface ZenitChatMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  sources?: string[];
  tools?: ZenitAgentToolUse[];
  alerts?: ZenitProduct[];
  pendingOrders?: ZenitAgentOrderSummary[];
}

interface ZenitChatWorkspaceProps {
  messages: ZenitChatMessage[];
  queuedMessages?: Array<{ id: number; text: string }>;
  streamingMessageId?: number | null;
  onStreamComplete?: () => void;
  agentStatus: ZenitAgentStatus | null;
  selectedModel: string;
  dateCutoff: string;
  sending: boolean;
  approvingOrderId: number | null;
  onSelectModel: (model: string) => void;
  onDateCutoffChange: (date: string) => void;
  onSendMessage: (message: string) => void;
  onRemoveQueuedMessage?: (id: number) => void;
  onApproveOrder: (orderId: number) => void;
  onOpenInventoryAlerts: () => void;
  onOpenSuggestions: (orderId?: number) => void;
}

const SUGGESTED_PROMPTS = [
  {
    title: 'Predecir desabasto a 7 días',
    subtitle: 'Qué medicamentos están en riesgo de agotarse',
    prompt: 'Ejecuta la predicción TFT para la fecha de corte actual y dime qué productos tienen alerta de desabasto.',
  },
  {
    title: 'Resumen del inventario',
    subtitle: 'Existencias actuales y prioridades Kraljic',
    prompt: 'Dame un resumen actual del inventario, cuántas unidades hay disponibles y cómo se distribuyen los cuadrantes Kraljic.',
  },
  {
    title: 'Historial de un medicamento',
    subtitle: 'Ventas recientes de Insulina glargina',
    prompt: 'Consulta el detalle y el historial de ventas de los últimos 14 días de Insulina glargina.',
  },
  {
    title: 'Sugerencias pendientes',
    subtitle: 'Órdenes de reabasto por revisar',
    prompt: 'Muéstrame las sugerencias de reabasto pendientes de aprobación.',
  },
  {
    title: 'Cobertura y compra sugerida',
    subtitle: 'Cuánto puede durar el inventario actual',
    prompt: 'Analiza la cobertura actual y dime qué medicamentos debo comprar y en qué cantidades.',
  },
  {
    title: 'Cotizar medicamentos',
    subtitle: 'Precios y cantidades del catálogo de prueba',
    prompt: 'Cotiza 20 cajas de Loratadina',
  },
];

function AnimatedAssistantMarkdown({
  content,
  animate,
  onProgress,
  onComplete,
}: {
  content: string;
  animate: boolean;
  onProgress?: () => void;
  onComplete?: () => void;
}) {
  const [visibleLength, setVisibleLength] = useState(() => (animate ? 0 : content.length));

  useEffect(() => {
    if (!animate) {
      setVisibleLength(content.length);
      return;
    }
    setVisibleLength(0);
    const step = Math.max(4, Math.ceil(content.length / 55));
    const timer = window.setInterval(() => {
      setVisibleLength((current) => {
        const next = Math.min(content.length, current + step);
        onProgress?.();
        if (next >= content.length) {
          window.clearInterval(timer);
          onComplete?.();
        }
        return next;
      });
    }, 22);
    return () => window.clearInterval(timer);
  }, [animate, content, onComplete, onProgress]);

  const isTyping = animate && visibleLength < content.length;
  const shown = isTyping ? content.slice(0, visibleLength) : content;

  return (
    <div className={`zenit-chat-markdown${isTyping ? ' is-typing' : ''}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{shown}</ReactMarkdown>
    </div>
  );
}

export function ZenitChatWorkspace({
  messages,
  queuedMessages = [],
  streamingMessageId = null,
  onStreamComplete,
  sending,
  approvingOrderId,
  onSendMessage,
  onRemoveQueuedMessage,
  onApproveOrder,
  onOpenInventoryAlerts,
  onOpenSuggestions,
}: ZenitChatWorkspaceProps) {
  const [input, setInput] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const scrollToEnd = () => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  };

  useEffect(() => {
    scrollToEnd();
  }, [messages, sending, queuedMessages.length]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = '36px';
    if (input) {
      el.style.height = `${Math.max(36, el.scrollHeight)}px`;
    }
  }, [input]);

  const handleCopy = async (messageId: number, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(messageId);
      window.setTimeout(() => {
        setCopiedId((current) => (current === messageId ? null : current));
      }, 2000);
    } catch {
      // Ignore clipboard permission errors.
    }
  };

  const submit = () => {
    const trimmed = input.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setInput('');
    if (textareaRef.current) {
      textareaRef.current.style.height = '36px';
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <section className="zenit-chat-workspace" aria-label="Agente ZENIT">
      <div className="zenit-chat-scroll">
        {messages.length === 0 ? (
          <div className="zenit-chat-welcome">
            <div className="zenit-chat-welcome-icon" aria-hidden="true">
              <Sparkles size={20} />
            </div>
            <h2>¿Qué revisamos hoy en el inventario?</h2>
            <p className="zenit-chat-welcome-sub">
              Pregunta por existencias, historial de ventas, medicamentos en riesgo de agotarse
              o sugerencias de reabasto.
            </p>

            <div className="zenit-chat-suggestions">
              {SUGGESTED_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  className="zenit-chat-suggestion-card group"
                  onClick={() => onSendMessage(item.prompt)}
                >
                  <div className="zenit-chat-suggestion-head">
                    <strong>{item.title}</strong>
                    <ArrowUpRight aria-hidden="true" size={15} className="zenit-chat-suggestion-arrow" />
                  </div>
                  <span>{item.subtitle}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="zenit-chat-thread" role="log" aria-live="polite">
            {messages.map((message) => {
              const isStreaming = message.role === 'assistant' && streamingMessageId === message.id;
              const isCopied = copiedId === message.id;
              return (
                <article key={message.id} className={`zenit-chat-turn is-${message.role}`}>
                  {message.role === 'assistant' && (
                    <span className="zenit-chat-avatar" aria-hidden="true">
                      <Bot size={16} />
                    </span>
                  )}
                  <div className="zenit-chat-bubble">
                    {message.role === 'assistant' ? (
                      <AnimatedAssistantMarkdown
                        content={message.content}
                        animate={isStreaming}
                        onProgress={scrollToEnd}
                        onComplete={onStreamComplete}
                      />
                    ) : (
                      <div className="zenit-chat-markdown">
                        <p>{message.content}</p>
                      </div>
                    )}

                    {message.role === 'assistant' && !isStreaming && (
                      <div className="zenit-chat-actions">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          className={isCopied ? 'text-primary hover:text-primary' : 'text-muted-foreground'}
                          aria-label={isCopied ? 'Respuesta copiada' : 'Copiar respuesta'}
                          onClick={() => void handleCopy(message.id, message.content)}
                        >
                          {isCopied ? (
                            <>
                              <Check aria-hidden="true" size={13} />
                              <span>Copiado</span>
                            </>
                          ) : (
                            <>
                              <Copy aria-hidden="true" size={13} />
                              <span>Copiar</span>
                            </>
                          )}
                        </Button>
                      </div>
                    )}

                    {message.role === 'assistant'
                      && !isStreaming
                      && message.alerts
                      && message.alerts.length > 0 && (
                        <Card size="sm" className="mt-3.5 border-border/80 bg-card/75 shadow-sm">
                          <CardHeader className="border-b border-border/60">
                            <CardTitle className="text-xs font-semibold tracking-tight text-foreground">
                              Riesgo de desabasto (≥ 50%)
                            </CardTitle>
                            <CardAction>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="text-primary hover:text-primary"
                                onClick={onOpenInventoryAlerts}
                              >
                                Ver en inventario
                                <ArrowRight aria-hidden="true" size={13} />
                              </Button>
                            </CardAction>
                          </CardHeader>
                          <CardContent>
                            <ul className="zenit-chat-alert-list">
                              {message.alerts.slice(0, 6).map((alert) => (
                                <li key={alert.producto}>
                                  <div>
                                    <strong>{alert.producto}</strong>
                                    <span>{alert.cuadrante_kraljic}</span>
                                  </div>
                                  <Badge variant="destructive" className="font-mono tabular-nums">
                                    {alert.probabilidad !== null
                                      ? `${(alert.probabilidad * 100).toFixed(1)}%`
                                      : '≥ 50%'}
                                  </Badge>
                                </li>
                              ))}
                            </ul>
                          </CardContent>
                        </Card>
                      )}

                    {message.role === 'assistant'
                      && !isStreaming
                      && message.pendingOrders
                      && message.pendingOrders.length > 0 && (
                        <Card size="sm" className="mt-3.5 border-border/80 bg-card/75 shadow-sm">
                          <CardHeader className="border-b border-border/60">
                            <CardTitle className="text-xs font-semibold tracking-tight text-foreground">
                              Sugerencias de reabasto
                            </CardTitle>
                            <CardAction>
                              <Button
                                type="button"
                                variant="ghost"
                                size="xs"
                                className="text-primary hover:text-primary"
                                onClick={() => onOpenSuggestions()}
                              >
                                Ver todas
                                <ArrowRight aria-hidden="true" size={13} />
                              </Button>
                            </CardAction>
                          </CardHeader>
                          <CardContent>
                            <ul className="zenit-chat-order-list">
                              {message.pendingOrders.slice(0, 5).map((order) => (
                                <li key={order.id}>
                                  <div>
                                    <strong>{order.producto}</strong>
                                    <span>{order.cuadrante_kraljic} · Cantidad: Por definir</span>
                                    <Button
                                      type="button"
                                      variant="link"
                                      size="xs"
                                      className="h-auto w-fit p-0 text-xs"
                                      aria-label={`Ver sugerencia para ${order.producto}`}
                                      onClick={() => onOpenSuggestions(order.id)}
                                    >
                                      Ver sugerencia
                                    </Button>
                                  </div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    disabled={approvingOrderId === order.id}
                                    onClick={() => onApproveOrder(order.id)}
                                  >
                                    <CheckCircle2 aria-hidden="true" size={14} />
                                    {approvingOrderId === order.id ? 'Aprobando…' : 'Aprobar'}
                                  </Button>
                                </li>
                              ))}
                            </ul>
                          </CardContent>
                        </Card>
                      )}
                  </div>
                </article>
              );
            })}

            {sending && (
              <article className="zenit-chat-turn is-assistant is-thinking" aria-label="Pensando respuesta">
                <span className="zenit-chat-avatar is-pulsing" aria-hidden="true">
                  <Bot size={16} />
                </span>
                <div className="zenit-chat-bubble is-thinking-bubble">
                  <div className="zenit-thinking-indicator">
                    <span className="zenit-thinking-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    <span className="zenit-chat-thinking-text">Pensando</span>
                  </div>
                </div>
              </article>
            )}
            <div ref={endRef} />
          </div>
        )}
      </div>

      <div className="zenit-chat-composer-wrap">
        {queuedMessages.length > 0 && (
          <div className="zenit-chat-queue" role="status" aria-live="polite">
            <span className="zenit-chat-queue-title">
              <Clock aria-hidden="true" size={13} />
              En cola ({queuedMessages.length})
            </span>
            <ul className="zenit-chat-queue-list">
              {queuedMessages.map((item) => (
                <li key={item.id} className="zenit-chat-queue-item">
                  <span>{item.text}</span>
                  {onRemoveQueuedMessage && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Cancelar mensaje en cola: ${item.text}`}
                      onClick={() => onRemoveQueuedMessage(item.id)}
                    >
                      <X aria-hidden="true" size={13} />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}

        <form
          className="zenit-chat-composer"
          onSubmit={handleSubmit}
          onClick={() => textareaRef.current?.focus()}
        >
          <label htmlFor="zenit-agent-input" className="sr-only">
            Pregunta al agente ZENIT
          </label>
          <textarea
            ref={textareaRef}
            id="zenit-agent-input"
            rows={1}
            value={input}
            onChange={(event) => setInput(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              sending
                ? 'Escribe otro mensaje para ponerlo en cola…'
                : 'Escribe un mensaje para consultar el inventario o predecir desabasto…'
            }
          />

          <Button
            type="submit"
            size="icon"
            className="size-9 rounded-full shadow-xs"
            aria-label={sending ? 'Poner mensaje en cola' : 'Enviar consulta'}
            title={sending ? 'Poner en cola para enviar al terminar' : 'Enviar'}
            disabled={!input.trim()}
          >
            <Send aria-hidden="true" size={15} />
          </Button>
        </form>
      </div>
    </section>
  );
}
