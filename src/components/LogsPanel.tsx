// LogsPanel — 📜 Kayıtlar görünümü (prompt 196, ikinci kısım). Ümit: "ayrıca tüm logları bi yerde göstersin. ben adım adım
// okuyabiliyim. arama yapabiliyim." ve "yanlış olduğunu düşündüğüm yer olursa metni seçip sağ tıklayıp fikir yazabiliyim.
// enter a basınca mycl e gönderiyim o fikri".
//
// Sağ çekmece (SummaryPanel deseni: Esc ve dış tık kapatır). Açılınca ve her aramada orkestratörden `load_logs` ister; arama
// kayıt dosyalarının tamamında yapılır, yanıt en yeni satırlarla sınırlıdır ve sınır burada yazılır (okuyucu:
// orchestrator/src/log-view.ts). Bir satırda metin seçilip sağ tıklanınca "Fikir yaz" kutusu açılır; Enter seçilen metni,
// kaydın kimliğini ve fikri sohbete kullanıcı iletisi olarak gönderir. İleti `keep_running` taşır: koşan iş durmaz, fikir iş
// bitince işlenir.

import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { LogViewState } from "../types/events";
import { useEscapeToClose, useOutsideClickClose } from "../hooks/useDismissable";

interface Props {
  open: boolean;
  /** Son `logs_loaded` yanıtı (null = henüz istenmedi). */
  view: LogViewState | null;
  onClose: () => void;
  /** Kayıtları iste; boş arama en yeni kayıtları getirir. */
  onLoad: (query: string) => void;
  /** Fikir iletisini sohbete kullanıcı iletisi olarak gönder (koşan işi durdurmadan). */
  onIdea: (text: string) => void;
}

interface IdeaDraft {
  x: number;
  y: number;
  selected: string;
  ids: string[];
  text: string;
}

function fmtTime(ts: number): string {
  if (!ts) return "zaman yok";
  const d = new Date(ts);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getDate())}.${p(d.getMonth() + 1)} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

/** Fikir iletisi (prompt 196, madde 6): seçilen metin, kaydın kimliği ve fikir. Kimlik `<dosya>:<satır>` → `.mycl/<dosya> satır N`. */
function formatIdeaMessage(selected: string, ids: string[], idea: string): string {
  const where = ids.map((id) => {
    const i = id.lastIndexOf(":");
    return `.mycl/${id.slice(0, i)} satır ${id.slice(i + 1)}`;
  });
  return [
    "💡 Kayıtlar görünümünden fikir",
    `Kayıt: ${where.join(" – ")}`,
    `Seçilen metin: «${selected}»`,
    `Fikrim: ${idea}`,
  ].join("\n");
}

const smallBtn = {
  background: "none",
  border: "1px solid var(--border, #333)",
  borderRadius: 6,
  color: "var(--fg, #ddd)",
  cursor: "pointer",
  font: "inherit",
  fontSize: 11,
  padding: "2px 8px",
} as const;

export function LogsPanel({ open, view, onClose, onLoad, onIdea }: Props) {
  const panelRef = useRef<HTMLElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [idea, setIdea] = useState<IdeaDraft | null>(null);
  const [sent, setSent] = useState(false);
  // Fikir kutusu açıkken Esc yalnız kutuyu kapatır (kutunun kendi işleyicisi); panel açık kalır.
  useEscapeToClose(open, onClose, idea === null);
  useOutsideClickClose(open, onClose, panelRef);

  const load = (q: string) => {
    setLoading(true);
    setSent(false);
    onLoad(q);
  };
  const loadRef = useRef(load);
  loadRef.current = load;
  const queryRef = useRef(query);
  queryRef.current = query;
  // Açılışta en yeni kayıtları (ya da son aramayı) iste; kapanınca fikir kutusu kapanır.
  useEffect(() => {
    if (!open) {
      setIdea(null);
      return;
    }
    loadRef.current(queryRef.current);
  }, [open]);
  // Yanıt gelince okuma biter ve liste en yeni satıra iner.
  useEffect(() => {
    setLoading(false);
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view]);

  if (!open) return null;

  const rows = view?.rows ?? [];

  const onContextMenu = (e: ReactMouseEvent) => {
    const sel = window.getSelection();
    const selected = sel ? sel.toString().trim() : "";
    if (!sel || !selected) return; // seçim yok → olağan menü
    const rowId = (n: Node | null): string | undefined => {
      const el = n instanceof Element ? n : n?.parentElement;
      return el?.closest<HTMLElement>("[data-log-id]")?.dataset.logId;
    };
    const order = (id: string) => rows.findIndex((r) => r.id === id);
    const ids = Array.from(
      new Set([rowId(sel.anchorNode), rowId(sel.focusNode)].filter((x): x is string => !!x)),
    ).sort((a, b) => order(a) - order(b));
    if (ids.length === 0) return; // seçim bir kayıt satırında değil
    e.preventDefault();
    setIdea({ x: e.clientX, y: e.clientY, selected, ids, text: "" });
  };

  const sendIdea = () => {
    if (!idea) return;
    const t = idea.text.trim();
    if (!t) return;
    onIdea(formatIdeaMessage(idea.selected, idea.ids, t));
    setIdea(null);
    setSent(true);
    window.getSelection()?.removeAllRanges();
  };

  const searched = view?.query ? ` («${view.query}» araması)` : "";
  const status = loading
    ? "Kayıtlar okunuyor…"
    : view === null
      ? ""
      : view.matched > rows.length
        ? `${view.matched} satırdan en yeni ${rows.length} satır gösteriliyor${searched}; daha eskisi için aramayı daralt.`
        : `${rows.length} satır${searched}.`;

  return (
    <aside
      ref={panelRef}
      aria-label="Kayıtlar"
      style={{
        position: "fixed",
        top: 0,
        right: 0,
        width: 640,
        maxWidth: "96vw",
        height: "100vh",
        background: "var(--bg, #1e1e1e)",
        borderLeft: "1px solid var(--border, #333)",
        boxShadow: "-4px 0 16px rgba(0,0,0,0.3)",
        display: "flex",
        flexDirection: "column",
        zIndex: 50,
        color: "var(--fg, #ddd)",
      }}
    >
      <header
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "10px 12px",
          borderBottom: "1px solid var(--border, #333)",
          fontFamily: "var(--font-mono, monospace)",
          fontSize: 13,
        }}
      >
        <span style={{ whiteSpace: "nowrap" }}>📜 Kayıtlar</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              load(query);
            }
          }}
          placeholder="Ara, Enter — bütün kayıt dosyalarında"
          aria-label="Kayıtlarda ara"
          style={{
            flex: 1,
            minWidth: 0,
            background: "transparent",
            border: "1px solid var(--border, #333)",
            borderRadius: 6,
            color: "inherit",
            font: "inherit",
            fontSize: 12,
            padding: "3px 8px",
          }}
        />
        <button type="button" onClick={() => load(query)} disabled={loading} title="Kayıtları yeniden oku" style={smallBtn}>
          🔄 Yenile
        </button>
        <button
          type="button"
          onClick={onClose}
          title="Kapat (Esc)"
          aria-label="Kayıtlar panelini kapat"
          style={{ background: "none", border: "none", color: "var(--fg-dim, #999)", cursor: "pointer", fontSize: 18, lineHeight: 1 }}
        >
          ×
        </button>
      </header>
      <div
        style={{
          padding: "6px 12px",
          borderBottom: "1px solid var(--border, #333)",
          color: "var(--fg-dim, #999)",
          fontFamily: "var(--font-mono, monospace)",
          fontSize: 11,
        }}
      >
        {status} Metni seçip sağ tıkla: fikir yaz, Enter ile MyCL'e gönder.
        {sent && <span style={{ color: "#5fb36b" }}> ✓ Fikir sohbete gönderildi.</span>}
        {view?.errors.map((m) => (
          <div key={m} style={{ color: "#d0666f" }}>
            {m}
          </div>
        ))}
      </div>
      <div
        ref={listRef}
        onContextMenu={onContextMenu}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "4px 12px",
          fontFamily: "var(--font-mono, monospace)",
          fontSize: 11,
          lineHeight: 1.45,
        }}
      >
        {rows.map((r) => (
          <div key={r.id} data-log-id={r.id} style={{ padding: "4px 0", borderBottom: "1px solid var(--border, #2a2a2a)" }}>
            <div style={{ color: "var(--fg-dim, #888)" }}>
              {fmtTime(r.ts)} · {r.id}
            </div>
            <div style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", maxHeight: 180, overflowY: "auto" }}>{r.text}</div>
          </div>
        ))}
        {view !== null && !loading && rows.length === 0 && (
          <div style={{ color: "var(--fg-dim, #999)", padding: "8px 0" }}>Kayıt yok.</div>
        )}
      </div>
      {idea && (
        <div
          role="dialog"
          aria-label="Fikir yaz"
          style={{
            position: "fixed",
            left: Math.max(8, Math.min(idea.x, window.innerWidth - 360)),
            top: Math.max(8, Math.min(idea.y, window.innerHeight - 150)),
            width: 340,
            zIndex: 60,
            background: "var(--bg, #1e1e1e)",
            border: "1px solid var(--border, #555)",
            borderRadius: 8,
            boxShadow: "0 4px 16px rgba(0,0,0,0.4)",
            padding: 10,
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <span>💡 Fikir yaz</span>
            <button type="button" onClick={() => setIdea(null)} title="Vazgeç (Esc)" style={smallBtn}>
              ×
            </button>
          </div>
          <input
            autoFocus
            value={idea.text}
            onChange={(e) => {
              const v = e.target.value;
              setIdea((d) => (d ? { ...d, text: v } : d));
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setIdea(null);
              } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                sendIdea();
              }
            }}
            placeholder="Fikrin… Enter: MyCL'e gönder · Esc: vazgeç"
            aria-label="Fikir"
            style={{
              width: "100%",
              boxSizing: "border-box",
              background: "transparent",
              border: "1px solid var(--border, #444)",
              borderRadius: 6,
              color: "inherit",
              font: "inherit",
              padding: "4px 8px",
            }}
          />
          <div style={{ marginTop: 6, color: "var(--fg-dim, #999)", fontSize: 11, wordBreak: "break-all" }}>
            {idea.ids.join(" – ")} · «{idea.selected.length > 160 ? `${idea.selected.slice(0, 160)}…` : idea.selected}»
          </div>
        </div>
      )}
    </aside>
  );
}
