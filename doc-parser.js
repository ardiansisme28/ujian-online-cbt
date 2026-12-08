const DocQuestionParser = {
  async parseFile(file) {
    const ext = file.name.split(".").pop().toLowerCase();
    let rawText = "";

    if (ext === "docx" && typeof mammoth !== "undefined") {
      const buf = await file.arrayBuffer();
      const res = await mammoth.extractRawText({ arrayBuffer: buf });
      rawText = res.value;
    } else {
      const txt = await file.text();
      rawText = txt.replace(/\{\\[^{}]+\}|\\[a-z]+\d*\s?|[{}]/gi, "\n");
    }
    return this.parseText(rawText);
  },

  parseText(text) {
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const list = [];
    let cur = null;

    for (const line of lines) {
      const qMatch = line.match(/^(\d+)[\.\)]\s*(.+)/);
      if (qMatch) {
        if (cur) list.push(cur);
        cur = { Tipe: "PG", Pertanyaan: qMatch[2], Opsi_A: "", Opsi_B: "", Opsi_C: "", Opsi_D: "", Opsi_E: "", Kunci_PG: "" };
        continue;
      }
      if (!cur) continue;

      const optMatch = line.match(/^([A-E])[\.\)]\s*(.+)/i);
      if (optMatch) {
        cur["Opsi_" + optMatch[1].toUpperCase()] = optMatch[2];
        continue;
      }

      const keyMatch = line.match(/^(?:Kunci|Jawaban)\s*[:=]\s*([A-E])/i);
      if (keyMatch) {
        cur.Kunci_PG = keyMatch[1].toUpperCase();
        if (!cur.Opsi_A && !cur.Opsi_B) cur.Tipe = "ESAI";
        continue;
      }

      if (!cur.Opsi_A) cur.Pertanyaan += " " + line;
    }

    if (cur) {
      if (!cur.Opsi_A && !cur.Opsi_B) cur.Tipe = "ESAI";
      list.push(cur);
    }
    return list;
  }
};