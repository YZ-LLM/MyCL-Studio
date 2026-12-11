// Prompt 233: Ayarlar → Özellikler içinde "Faz 8 kod yazarı". Varsayılan bugünkü uzak model; öteki seçenek bilgisayardaki
// Ollama modeli. Model adı hiçbir yere sabit yazılmaz: liste Ollama'nın kendisinden gelir (GET /api/tags), kullanıcı seçer.

import { useEffect, useState, type CSSProperties } from "react";
import type { HeatGuardStatus, OllamaModelInfo, Phase8WriterConfig } from "../types/events";

export interface OllamaModelsState {
  url: string;
  ok: boolean;
  models: OllamaModelInfo[];
  error?: string;
}

interface Props {
  /** Kayıtlı değer (orkestratörden); yüklenmediyse null. */
  value: Phase8WriterConfig | null;
  /** Prompt 234: ısı bekçisinin durumu (yalnız kayıtlı yazar yerel modelse gelir). */
  heatGuard?: HeatGuardStatus | null;
  /** Son model listesi cevabı; henüz istenmediyse null. */
  models: OllamaModelsState | null;
  onSave: (writer: Phase8WriterConfig) => void;
  onListModels: (url: string) => void;
}

const box: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: 12,
  border: "1px solid var(--border)",
  borderRadius: 6,
};
const row: CSSProperties = { display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" };
const input: CSSProperties = {
  padding: "4px 6px",
  borderRadius: 4,
  border: "1px solid var(--border)",
  background: "var(--bg-elevated)",
  color: "var(--fg-bright)",
  fontSize: 12,
};
const button: CSSProperties = { ...input, padding: "4px 10px", cursor: "pointer" };
const hint: CSSProperties = { fontSize: 11, color: "var(--fg-dim)" };

type NumKey = "num_ctx" | "num_predict" | "temperature" | "input_limit";
const NUMBERS: Array<{ key: NumKey; label: string; int: boolean }> = [
  { key: "num_ctx", label: "Bağlam penceresi (token)", int: true },
  { key: "num_predict", label: "Cevap sınırı (token)", int: true },
  { key: "input_limit", label: "Girdi sınırı (token)", int: true },
  { key: "temperature", label: "Sıcaklık", int: false },
];

/** Alanın geçerli değeri ya da null (tam sayı alanları 0'dan büyük, sıcaklık 0 ile 2 arası). */
function parseField(text: string, int: boolean): number | null {
  const n = Number(text.replace(",", "."));
  if (!Number.isFinite(n)) return null;
  if (int) return Number.isInteger(n) && n > 0 ? n : null;
  return n >= 0 && n <= 2 ? n : null;
}

export function Phase8WriterSettings({ value, heatGuard = null, models, onSave, onListModels }: Props) {
  const [draft, setDraft] = useState<Phase8WriterConfig | null>(value);
  const [texts, setTexts] = useState<Record<NumKey, string>>({ num_ctx: "", num_predict: "", temperature: "", input_limit: "" });
  useEffect(() => {
    setDraft(value);
    if (value) {
      setTexts({
        num_ctx: String(value.num_ctx),
        num_predict: String(value.num_predict),
        temperature: String(value.temperature),
        input_limit: String(value.input_limit),
      });
    }
  }, [value]);
  // Yerel yazar seçiliyse liste kendiliğinden istenir (ayar açılınca ve adres değişip kaydedilince).
  useEffect(() => {
    if (value?.kind === "ollama") onListModels(value.ollama_url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.kind, value?.ollama_url]);

  if (!draft) return <div style={box}>🖥️ Faz 8 kod yazarı ayarı yükleniyor…</div>;

  const parsed = NUMBERS.map((f) => ({ ...f, n: parseField(texts[f.key], f.int) }));
  const invalid = parsed.filter((f) => f.n === null).map((f) => f.label);
  const listed = models !== null && models.ok && models.url === draft.ollama_url ? models.models : null;
  const selectedMissing = draft.ollama_model !== "" && listed !== null && !listed.some((m) => m.name === draft.ollama_model);
  const save = () => {
    if (invalid.length > 0) return;
    const next = { ...draft };
    for (const f of parsed) next[f.key] = f.n as number;
    onSave(next);
  };

  return (
    <div style={box} data-testid="settings-phase8-writer">
      <div style={{ fontSize: 13, color: "var(--fg-bright)" }}>🖥️ Faz 8 kod yazarı</div>
      <div style={hint}>
        Faz 8'de proje kodunu kim yazar. Yerel model seçilirse planın üretim dosyalarını bilgisayarındaki Ollama modeli yazar;
        testleri, hata analizini, test güçlendirmeyi, bağımsız düşman testini ve bütün düzeltmeleri uzak model yapar. Yerel model
        kod çıkaramazsa ya da Ollama'ya ulaşılamazsa o iş görünür bir iletiyle uzak modele geçer.
      </div>
      <label style={row}>
        <input type="radio" checked={draft.kind === "remote"} onChange={() => setDraft({ ...draft, kind: "remote" })} />
        <span style={{ fontSize: 12 }}>Uzak model (bugünkü yazar)</span>
      </label>
      <label style={row}>
        <input type="radio" checked={draft.kind === "ollama"} onChange={() => setDraft({ ...draft, kind: "ollama" })} />
        <span style={{ fontSize: 12 }}>Bilgisayardaki Ollama modeli</span>
      </label>
      {draft.kind === "ollama" && (
        <>
          <div style={row}>
            <span style={{ fontSize: 12, minWidth: 140 }}>Ollama adresi</span>
            <input
              style={{ ...input, flex: 1, minWidth: 200 }}
              value={draft.ollama_url}
              onChange={(e) => setDraft({ ...draft, ollama_url: e.target.value.trim() })}
            />
            <button type="button" style={button} onClick={() => onListModels(draft.ollama_url)}>
              Modelleri listele
            </button>
          </div>
          <div style={row}>
            <span style={{ fontSize: 12, minWidth: 140 }}>Model</span>
            <select
              style={{ ...input, flex: 1, minWidth: 200 }}
              value={draft.ollama_model}
              onChange={(e) => setDraft({ ...draft, ollama_model: e.target.value })}
            >
              <option value="">— model seç —</option>
              {(listed ?? []).map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name}
                  {m.parameter_size ? ` (${m.parameter_size}${m.quantization_level ? `, ${m.quantization_level}` : ""})` : ""}
                </option>
              ))}
              {draft.ollama_model !== "" && (listed === null || selectedMissing) && (
                <option value={draft.ollama_model}>{draft.ollama_model} (listede görülmedi)</option>
              )}
            </select>
          </div>
          {models !== null && !models.ok && models.url === draft.ollama_url && (
            <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Ollama'ya ulaşılamadı: {models.error}</div>
          )}
          {listed !== null && listed.length === 0 && <div style={hint}>Ollama'da model yok. Önce bir model indir (ollama pull).</div>}
          {selectedMissing && (
            <div style={{ ...hint, color: "var(--error, #e5534b)" }}>
              ⚠️ Seçili model Ollama'nın listesinde yok; Faz 8 bu modelle yazamaz, uzak yazara geçer.
            </div>
          )}
          {parsed.map((f) => (
            <div style={row} key={f.key}>
              <span style={{ fontSize: 12, minWidth: 140 }}>{f.label}</span>
              <input
                style={{ ...input, width: 100 }}
                value={texts[f.key]}
                onChange={(e) => setTexts({ ...texts, [f.key]: e.target.value })}
              />
            </div>
          ))}
          <div style={hint}>
            Yerel model her dosyada proje kurallarını ve dosyanın iş tanımını alır. Girdi her çağrıdan önce ölçülür; sınırı aşan
            dosya görünür iletiyle uzak modele geçer. Bağlam penceresi girdiyi, düşünmeyi ve kodu birlikte taşır.
          </div>
          {heatGuard !== null && (
            <div style={{ ...box, gap: 4 }} data-testid="settings-heat-guard">
              <div style={{ fontSize: 12, color: "var(--fg-bright)" }}>🌡️ Isı bekçisi</div>
              {!heatGuard.supported ? (
                <div style={hint}>Isı bekçisi yalnız macOS'ta var.</div>
              ) : heatGuard.error ? (
                <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Durum okunamadı: {heatGuard.error}</div>
              ) : (
                <div style={hint}>{heatGuard.running ? "✅ Çalışıyor." : "⚠️ Çalışmıyor."}</div>
              )}
              {heatGuard.supported && heatGuard.command && (
                <>
                  <div style={hint}>
                    Fansız makinede ısı ağır düzeye çıkınca Düşük Güç Modu'nu açar, ısı normale dönünce kapatır. Yönetici hakkı ister:
                    terminalde sen başlatırsın, şifreyi sen girersin (MyCL şifre istemez). Betik kök sahipli klasöre kopyalanır;
                    Ctrl-C ile durur ve modu kapalı bırakır.
                  </div>
                  <code style={{ ...input, userSelect: "all", whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{heatGuard.command}</code>
                </>
              )}
            </div>
          )}
        </>
      )}
      {invalid.length > 0 && (
        <div style={{ ...hint, color: "var(--error, #e5534b)" }}>⚠️ Geçersiz değer: {invalid.join(", ")}</div>
      )}
      <div style={row}>
        <button type="button" style={button} onClick={save} disabled={invalid.length > 0}>
          Kaydet
        </button>
        <span style={hint}>
          Kayıtlı: {value?.kind === "ollama" ? `yerel model ${value.ollama_model || "(seçilmedi)"}` : "uzak model"}
        </span>
      </div>
    </div>
  );
}
