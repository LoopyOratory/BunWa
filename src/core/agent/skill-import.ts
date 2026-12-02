import { unzipSync } from 'fflate';

/**
 * Skill imports are deliberately file-shaped: a Markdown file is one skill,
 * a ZIP is many. The ZIP path never touches disk, so traversal names are
 * harmless — but size and entry-count limits still matter (a 5 MB upload can
 * inflate to gigabytes).
 */
export const MAX_SKILL_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_SKILL_UNCOMPRESSED_BYTES = 2 * 1024 * 1024;
export const MAX_SKILLS_PER_IMPORT = 50;
export const MAX_SKILL_NAME_LENGTH = 80;
export const MAX_SKILL_INSTRUCTIONS_LENGTH = 20_000;
const MAX_SKILL_DESCRIPTION_LENGTH = 240;

export interface ParsedSkillDraft {
  name: string;
  description: string;
  instructions: string;
  /** Where the skill came from: the uploaded filename or the ZIP entry path. */
  source: string;
}

export interface ParseSkillsResult {
  skills: ParsedSkillDraft[];
  warnings: string[];
}

export class SkillImportError extends Error {}

function decode(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function cleanName(value: string): string {
  return value
    .replace(/^#+\s*/, '')
    .replace(/[*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SKILL_NAME_LENGTH);
}

/** "order-lookup.md" → "Order lookup", "SKILL.md" → "SKILL". */
export function skillNameFromFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? filename;
  const withoutExtension = base.replace(/\.(md|markdown)$/i, '');
  const words = withoutExtension.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return 'Untitled skill';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A folder-style skill (`my-skill/SKILL.md`) is common in agent-skill
 * archives: the folder is the real name, the file is only the convention.
 */
function fallbackNameForPath(path: string): string {
  const parts = path.split('/').filter(Boolean);
  const base = parts[parts.length - 1] ?? path;
  if (/^skill\.(md|markdown)$/i.test(base) && parts.length > 1) {
    return skillNameFromFilename(parts[parts.length - 2]);
  }
  return skillNameFromFilename(base);
}

interface Frontmatter {
  data: Record<string, string>;
  body: string;
}

/** Minimal YAML frontmatter: scalar `key: value` pairs, quoted or bare. */
function splitFrontmatter(text: string): Frontmatter {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const match = normalized.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/);
  if (!match) return { data: {}, body: normalized.trim() };
  const data: Record<string, string> = {};
  for (const line of match[1].split('\n')) {
    const pair = line.match(/^\s*([A-Za-z][\w-]*)\s*:\s*(.*)\s*$/);
    if (!pair) continue;
    let value = pair[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) data[pair[1].toLowerCase()] = value;
  }
  return { data, body: normalized.slice(match[0].length).trim() };
}

/** The first Markdown H1 becomes the skill name when frontmatter has none. */
function takeHeading(body: string): { heading: string | null; rest: string } {
  const lines = body.split('\n');
  const index = lines.findIndex((line) => /^#\s+\S/.test(line.trim()));
  if (index === -1) return { heading: null, rest: body };
  const heading = lines[index].trim().replace(/^#\s+/, '');
  const rest = [...lines.slice(0, index), ...lines.slice(index + 1)].join('\n').trim();
  return { heading, rest };
}

function firstParagraph(body: string): string {
  const blocks = body
    .split(/\n\s*\n/)
    .map((block) => block.replace(/^#+\s+.*$/gm, '').trim())
    .filter(Boolean);
  const paragraph = blocks[0] ?? '';
  return paragraph.replace(/\s+/g, ' ').slice(0, MAX_SKILL_DESCRIPTION_LENGTH);
}

export function parseSkillMarkdown(filename: string, text: string): ParsedSkillDraft {
  const { data, body } = splitFrontmatter(text);
  const heading = takeHeading(body);
  const folderSkill = /(^|\/)skill\.(md|markdown)$/i.test(filename);
  const name =
    cleanName(data.name || data.title || '') ||
    (folderSkill ? fallbackNameForPath(filename) : cleanName(heading.heading || '')) ||
    fallbackNameForPath(filename);
  const instructions = (!folderSkill && heading.heading ? heading.rest : body).trim();
  if (!instructions) {
    throw new SkillImportError(`${filename} has no skill instructions.`);
  }
  return {
    name,
    description: (data.description || firstParagraph(instructions)).slice(0, MAX_SKILL_DESCRIPTION_LENGTH),
    instructions: instructions.slice(0, MAX_SKILL_INSTRUCTIONS_LENGTH),
    source: filename,
  };
}

function isMarkdownEntry(path: string): boolean {
  if (/\.(md|markdown)$/i.test(path) === false) return false;
  const parts = path.split('/');
  if (parts.some((part) => part.startsWith('.'))) return false;
  if (parts[0] === '__MACOSX') return false;
  return true;
}

/**
 * Read the central directory before inflating anything. A 5 MB upload can
 * legally expand to gigabytes; `unzipSync` would do that work first and only
 * then let the size check run, which is too late for the process.
 */
function preflightZip(bytes: Uint8Array, filename: string): { entries: number; markdownBytes: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const stop = Math.max(0, bytes.byteLength - 66_000);
  for (let offset = bytes.byteLength - 22; offset >= stop; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd === -1) throw new SkillImportError('This ZIP is missing its central directory.');
  const totalEntries = view.getUint16(eocd + 10, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (directoryOffset === 0xffffffff || totalEntries === 0xffff) {
    throw new SkillImportError('ZIP64 archives are not supported; re-zip the skills without ZIP64.');
  }
  if (totalEntries > 500) {
    throw new SkillImportError('The ZIP contains too many files; import a smaller archive.');
  }

  let cursor = directoryOffset;
  let markdownBytes = 0;
  let markdownEntries = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (cursor + 46 > bytes.byteLength || view.getUint32(cursor, true) !== 0x02014b50) {
      throw new SkillImportError('This ZIP has a damaged central directory.');
    }
    const uncompressed = view.getUint32(cursor + 24, true);
    const nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true);
    const commentLength = view.getUint16(cursor + 32, true);
    if (uncompressed === 0xffffffff) {
      throw new SkillImportError('ZIP64 archives are not supported; re-zip the skills without ZIP64.');
    }
    const name = new TextDecoder('utf-8', { fatal: false }).decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength),
    );
    if (isMarkdownEntry(name)) {
      markdownBytes += uncompressed;
      markdownEntries += 1;
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (markdownBytes > MAX_SKILL_UNCOMPRESSED_BYTES) {
    throw new SkillImportError('The ZIP expands to more than 2 MB of skill text.');
  }
  if (markdownEntries > MAX_SKILLS_PER_IMPORT) {
    throw new SkillImportError(
      `Import at most ${MAX_SKILLS_PER_IMPORT} skills at a time; ${filename} has ${markdownEntries}.`,
    );
  }
  return { entries: totalEntries, markdownBytes };
}

/** Two skills called "Support" must not collide in the agent's prompt. */
function uniqueName(name: string, used: Set<string>): string {
  const key = name.toLowerCase();
  if (!used.has(key)) {
    used.add(key);
    return name;
  }
  let index = 2;
  while (used.has(`${key} (${index})`)) index += 1;
  const next = `${name} (${index})`;
  used.add(next.toLowerCase());
  return next;
}

export function parseSkillZip(bytes: Uint8Array, filename = 'skills.zip'): ParseSkillsResult {
  if (bytes.byteLength > MAX_SKILL_UPLOAD_BYTES) {
    throw new SkillImportError('Skill uploads are limited to 5 MB.');
  }
  // Read sizes from the central directory first; never inflate a bomb.
  preflightZip(bytes, filename);
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new SkillImportError(`${filename} is not a readable ZIP file.`);
  }

  const paths = Object.keys(entries).filter(isMarkdownEntry).sort();
  if (!paths.length) {
    throw new SkillImportError('The ZIP contains no Markdown (.md) skill files.');
  }
  if (paths.length > MAX_SKILLS_PER_IMPORT) {
    throw new SkillImportError(`Import at most ${MAX_SKILLS_PER_IMPORT} skills at a time; ${filename} has ${paths.length}.`);
  }

  const skills: ParsedSkillDraft[] = [];
  const warnings: string[] = [];
  const used = new Set<string>();
  for (const path of paths) {
    const text = decode(entries[path]);
    if (!text.trim()) {
      warnings.push(`Skipped empty file ${path}.`);
      continue;
    }
    try {
      const skill = parseSkillMarkdown(path, text);
      skills.push({ ...skill, name: uniqueName(skill.name, used) });
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : `Could not read ${path}.`);
    }
  }
  if (!skills.length) {
    throw new SkillImportError('No usable Markdown skills were found in the ZIP.');
  }
  return { skills, warnings };
}

/** One entry point for the route: sniff by extension, then parse. */
export function parseSkillUpload(
  filename: string,
  bytes: Uint8Array,
): ParseSkillsResult {
  if (bytes.byteLength > MAX_SKILL_UPLOAD_BYTES) {
    throw new SkillImportError('Skill uploads are limited to 5 MB.');
  }
  if (/\.zip$/i.test(filename)) {
    return parseSkillZip(bytes, filename);
  }
  if (/\.(md|markdown)$/i.test(filename)) {
    const skill = parseSkillMarkdown(filename, decode(bytes));
    return { skills: [skill], warnings: [] };
  }
  throw new SkillImportError('Upload a Markdown (.md) or ZIP (.zip) file.');
}
