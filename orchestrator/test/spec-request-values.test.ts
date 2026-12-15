// Prompt 268 (deneme 286): istek "Uygulama 3210 portunda çalışsın, 3001 kullanılmasın." dedi; Faz 1 özetinden şartnameye
// kadar değer düştü (şartname "the requested port" yazdı), hiçbir kapı yakalamadı. Önden çözüm şablonlarda (değer ve yasak
// aynen taşınır); güvenlik ağı şartname onayı sorusunun başında görünür satır (SAF denetim, yalnız sayılar, engellemez).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { missingRequestValues, requestNumbers, requestValuesNotice } from "../src/phase-4.js";
import { codeText, oneLine } from "./helpers/source-text.js";

const REQ = "Uygulama 3210 portunda çalışsın, 3001 kullanılmasın.";

describe("istekteki sayısal değerler şartnamede geçiyor mu", () => {
  it("3210 geçmeyen şartname → eksik listesi 3210 içerir", () => {
    const spec = "## Scope\nThe app listens on the requested port.\n- **AC1**: the server starts on the requested port.";
    expect(missingRequestValues(REQ, spec)).toContain("3210");
  });
  it("3210 ve 3001 geçen şartname → liste boş", () => {
    const spec = "- **AC1**: the server listens on port 3210.\n- Constraint: port 3001 must not be used.";
    expect(missingRequestValues(REQ, spec)).toEqual([]);
  });
  it("sayısız istek → liste boş, satır yok", () => {
    expect(missingRequestValues("Not ekleme ekranı olsun, silme onay sorsun.", "anything 42")).toEqual([]);
    expect(requestValuesNotice([])).toBeNull();
  });
  it("daha uzun sayının parçası eşleşme sayılmaz; ondalık ve binlik ayraç farkı eşleşir", () => {
    expect(missingRequestValues("3210 portu", "port 13210")).toEqual(["3210"]);
    expect(missingRequestValues("en çok 2,5 MB", "at most 2.5 MB")).toEqual([]);
    expect(missingRequestValues("10.000 kayıt", "10,000 records")).toEqual([]);
  });
  it("şartnamenin AC kimlikleri eksik küçük sayıyı gizlemez; ayraçsız biçim ondalığı eşlemez", () => {
    const spec = "- **AC1**: a\n- **AC2**: b\n- **AC3**: c\n- **AC4**: d\n- **AC5**: retries are limited.";
    expect(missingRequestValues("en fazla 5 deneme", spec)).toEqual(["5"]);
    expect(missingRequestValues("en çok 2,5 MB", "at most 25 MB")).toEqual(["2,5"]);
  });
  it("satır başındaki madde numarası değer sayılmaz", () => {
    expect(requestNumbers("1. Kayıt ekle\n2) Sil\nLimit 50 olsun")).toEqual(["50"]);
  });
  it("satır metni eksik değerleri adlandırır", () => {
    expect(requestValuesNotice(["3210", "3001"])).toBe("⚠️ İsteğinizdeki şu değer(ler) şartnamede yok: 3210, 3001");
  });
});

describe("kablolama (kaynak metni)", () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), "utf-8");
  const core = read("../src/base/production-schema-controller.ts");
  const ask = oneLine(codeText(core.slice(core.indexOf("protected async askApproval("), core.indexOf("const trIdx = options_tr.indexOf(selected_tr);"))));
  const p4 = read("../src/phase-4.ts");
  it("onay sorusu satırla başlar; otomatik onayda satır sohbete düşer (akış durmaz)", () => {
    expect(ask).toContain("const notice = this.opts.approvalNotice?.() ?? null;");
    expect(ask).toContain('const question_tr = (notice ? `${notice}\\n\\n` : "") + r.text + t(`askq.approval_suffix.${suffixKey}`, "tr");');
    expect(ask).toContain('if (auto !== null) { if (notice) emitChatMessage("system", notice);');
  });
  it("Faz 4 yalnız bu isteğin kullanıcı metnine bakar ve her taslakta yeniden hesaplar", () => {
    const check = oneLine(codeText(p4.slice(p4.indexOf("private async checkRequestValues("), p4.indexOf("abort(): void {"))));
    expect(check).toContain("const missing = this.userRequestText ? missingRequestValues(this.userRequestText, specToMarkdown(specInput)) : [];");
    expect(check).toContain("this.valuesNotice = requestValuesNotice(missing);");
    expect(check).toContain('event: "spec-request-values-missing"');
    expect(oneLine(codeText(read("../src/index.ts")))).toContain(
      "const p4 = new Phase4Controller({ state, config: cfg, spec, userRequestText: await currentTaskIntentText(state.project_root) });",
    );
  });
});

describe("şablonlar: değer ve yasak aynen taşınır", () => {
  const tmpl = (f: string) => oneLine(readFileSync(new URL(`../../assets/templates/${f}`, import.meta.url), "utf-8"));
  it.each(["phase-01-intent.md", "phase-02-precision.md", "phase-03-brief.md", "phase-04-spec.md"])("%s", (f) => {
    const t = tmpl(f);
    expect(t).toContain("Keep the user's literal values and prohibitions");
    expect(t).toContain('Never replace one with a generalization such as "the requested port".');
  });
  it("Faz 4: ölçülebilir kabul ölçütü ya da açık kısıt", () => {
    expect(tmpl("phase-04-spec.md")).toContain("as a measurable acceptance criterion or an explicit constraint");
  });
});
