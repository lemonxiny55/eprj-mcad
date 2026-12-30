export interface RawLogRecord {
  index: number;
  fileLine: number;
  type: string;
  id?: string;
  ticket?: number;
  client?: string;
  dataRaw: string;
  data: Record<string, unknown> | undefined;
}

export interface ResolvedAtom {
  key: string;
  id: string;
  type: string;
  ticket: number;
  client: string;
  dataRaw: string;
  data: Record<string, unknown> | undefined;
  deleted: boolean;
}

export interface DocSection {
  index: number;
  docType: string;
  uuid: string;
  client: string;
  updateTime?: number;
  version?: string;
  deleted: boolean;
  records: RawLogRecord[];
  atoms: ResolvedAtom[];
}

export interface ParsedLogStream {
  sections: DocSection[];
  totalRecords: number;
  warnings: string[];
}

const DELIMITER = '||';

function normalizeType(type: string): string {
  if (type === 'X_SIGNALS') return 'X_NET';
  if (type === 'X_SIGNAL_GROUP' || type === 'X_SIGNALS_GROUP') return 'X_NET_GROUP';
  return type;
}

function normalizeAtomKey(id: string, type: string): string {
  if (type === 'X_NET_GROUP' && !id.startsWith('[')) {
    return JSON.stringify(['X_NET_GROUP', id]);
  }
  return id;
}

function compareWinner(
  a: { ticket: number; client: string },
  b: { ticket: number; client: string },
): number {
  if (a.ticket !== b.ticket) {
    return a.ticket > b.ticket ? 1 : -1;
  }
  if (a.client !== b.client) {
    return a.client > b.client ? 1 : -1;
  }
  return 0;
}

/**
 * Splits an EasyEDA Pro 3.x log stream (.epcb2 / .esch2 / .efoo) into atomic records.
 * Official format: `{outerJSON}||{innerJSON}|` terminated by LF (last line may omit trailing `|`).
 */
export function splitLogRecords(rawText: string): Array<{ text: string; fileLine: number }> {
  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const records: Array<{ text: string; fileLine: number }> = [];
  const lines = text.split(/\r?\n/);

  let buffer = '';
  let startLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (buffer.length === 0) {
      if (line.trim().length === 0) continue;
      startLine = i + 1;
    }

    const joined = buffer.length === 0 ? line : `${buffer}\n${line}`;
    if (joined.endsWith('|||')) {
      // Deletion record terminated by `|` (`...||` + `|`)
      records.push({ text: joined.slice(0, -1), fileLine: startLine });
      buffer = '';
    } else if (joined.endsWith('||')) {
      // Deletion record at EOF (or without trailing `|`)
      records.push({ text: joined, fileLine: startLine });
      buffer = '';
    } else if (joined.endsWith('|')) {
      records.push({ text: joined.slice(0, -1), fileLine: startLine });
      buffer = '';
    } else if (i === lines.length - 1) {
      const trimmed = joined.trim();
      if (trimmed.length > 0) {
        records.push({ text: trimmed, fileLine: startLine });
      }
      buffer = '';
    } else {
      // Tolerate plain NDJSON lines without trailing pipe when outer+inner parse cleanly
      const sepIdx = joined.indexOf(DELIMITER);
      if (sepIdx > 0 && looksCompleteRecord(joined, sepIdx)) {
        records.push({ text: joined, fileLine: startLine });
        buffer = '';
      } else {
        buffer = joined;
      }
    }
  }

  if (buffer.trim().length > 0) {
    records.push({ text: buffer.trim(), fileLine: startLine });
  }

  return records;
}

function looksCompleteRecord(line: string, sepIdx: number): boolean {
  try {
    const head = JSON.parse(line.slice(0, sepIdx));
    if (!head || typeof head !== 'object' || typeof head.type !== 'string') return false;
    const body = line.slice(sepIdx + DELIMITER.length).trim();
    if (body === '') return true;
    JSON.parse(body);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses an EasyEDA Pro 3.x log stream into DOCHEAD sections with final-consistency atom resolution.
 */
export function parseEasyEdaLog(rawText: string): ParsedLogStream {
  const warnings: string[] = [];
  const rawChunks = splitLogRecords(rawText);
  const rawRecords: RawLogRecord[] = [];

  for (let i = 0; i < rawChunks.length; i++) {
    const { text, fileLine } = rawChunks[i];
    const sepIdx = text.indexOf(DELIMITER);
    if (sepIdx < 0) {
      warnings.push(`Line ${fileLine}: skipped record missing '||' separator`);
      continue;
    }

    const headStr = text.slice(0, sepIdx);
    const dataRaw = text.slice(sepIdx + DELIMITER.length);

    let head: Record<string, unknown>;
    try {
      const parsed = JSON.parse(headStr);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        warnings.push(`Line ${fileLine}: record header is not a JSON object`);
        continue;
      }
      head = parsed as Record<string, unknown>;
    } catch {
      warnings.push(`Line ${fileLine}: invalid header JSON`);
      continue;
    }

    const type = typeof head.type === 'string' ? normalizeType(head.type) : '';
    if (!type) {
      warnings.push(`Line ${fileLine}: missing record type`);
      continue;
    }

    let data: Record<string, unknown> | undefined;
    if (dataRaw.trim() !== '') {
      try {
        const parsedData = JSON.parse(dataRaw);
        if (parsedData && typeof parsedData === 'object' && !Array.isArray(parsedData)) {
          data = parsedData as Record<string, unknown>;
        }
      } catch {
        warnings.push(`Line ${fileLine}: invalid payload JSON for ${type}`);
      }
    }

    rawRecords.push({
      index: rawRecords.length,
      fileLine,
      type,
      id: typeof head.id === 'string' ? head.id : undefined,
      ticket: typeof head.ticket === 'number' && Number.isFinite(head.ticket) ? head.ticket : 0,
      client: typeof head.client === 'string' ? head.client : undefined,
      dataRaw,
      data,
    });
  }

  const sections: DocSection[] = [];
  let current: DocSection | null = null;

  for (const rec of rawRecords) {
    if (rec.type === 'DOCHEAD') {
      const d = rec.data ?? {};
      current = {
        index: sections.length,
        docType: typeof d.docType === 'string' ? d.docType : '',
        uuid: typeof d.uuid === 'string' ? d.uuid : '',
        client: typeof d.client === 'string' ? d.client : '',
        updateTime: typeof d.updateTime === 'number' ? d.updateTime : undefined,
        version: typeof d.version === 'string' ? d.version : undefined,
        deleted: false,
        records: [rec],
        atoms: [],
      };
      sections.push(current);
      continue;
    }

    if (!current) {
      current = {
        index: sections.length,
        docType: 'PCB',
        uuid: '',
        client: '',
        deleted: false,
        records: [],
        atoms: [],
      };
      sections.push(current);
    }
    current.records.push(rec);
  }

  for (const section of sections) {
    const atomMap = new Map<string, ResolvedAtom>();
    const order: string[] = [];

    for (const rec of section.records) {
      if (rec.type === 'DOCHEAD' || rec.type === 'EDIT_HEAD') continue;
      if (rec.type === 'DELETE_DOC') {
        if (rec.data && typeof rec.data.isDelete === 'boolean') {
          section.deleted = rec.data.isDelete;
        }
        continue;
      }

      const id = rec.id ?? `__anon_${rec.index}`;
      const key = normalizeAtomKey(id, rec.type);
      const candidate: ResolvedAtom = {
        key,
        id,
        type: rec.type,
        ticket: rec.ticket ?? 0,
        client: rec.client ?? section.client,
        dataRaw: rec.dataRaw,
        data: rec.data,
        deleted: rec.dataRaw.trim() === '',
      };

      const existing = atomMap.get(key);
      if (!existing) {
        atomMap.set(key, candidate);
        order.push(key);
      } else if (compareWinner(candidate, existing) >= 0) {
        atomMap.set(key, candidate);
      }
    }

    section.atoms = order
      .map((k) => atomMap.get(k)!)
      .filter((atom) => !atom.deleted);
  }

  return {
    sections: sections.filter((s) => !s.deleted),
    totalRecords: rawRecords.length,
    warnings,
  };
}
