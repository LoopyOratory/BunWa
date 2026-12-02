import { describe, expect, test } from 'bun:test';
import { strToU8, zipSync } from 'fflate';
import {
  MAX_SKILL_UNCOMPRESSED_BYTES,
  SkillImportError,
  parseSkillMarkdown,
  parseSkillUpload,
  parseSkillZip,
  skillNameFromFilename,
} from '../core/agent/skill-import';

const archive = (files: Record<string, string>): Uint8Array =>
  zipSync(Object.fromEntries(Object.entries(files).map(([path, body]) => [path, strToU8(body)])));

describe('skill Markdown parsing', () => {
  test('reads frontmatter name and description', () => {
    const skill = parseSkillMarkdown(
      'anything.md',
      ['---', 'name: Order lookup', 'description: Find an order by number', '---', '', 'Ask for the order number.', 'Then check the table.'].join('\n'),
    );
    expect(skill.name).toBe('Order lookup');
    expect(skill.description).toBe('Find an order by number');
    expect(skill.instructions).toBe('Ask for the order number.\nThen check the table.');
  });

  test('uses the H1 as the name and the first paragraph as the description', () => {
    const skill = parseSkillMarkdown(
      'ignored-name.md',
      '# Refund policy\n\nHandle refunds within seven days.\n\n## Steps\n\nCheck the receipt.',
    );
    expect(skill.name).toBe('Refund policy');
    expect(skill.description).toBe('Handle refunds within seven days.');
    expect(skill.instructions).toStartWith('Handle refunds within seven days.');
    expect(skill.instructions).not.toContain('# Refund policy');
  });

  test('falls back to a readable filename', () => {
    const skill = parseSkillMarkdown('order_lookup.md', 'Ask for the order number and look it up.');
    expect(skill.name).toBe('Order lookup');
    expect(skill.description).toBe('Ask for the order number and look it up.');
    expect(skillNameFromFilename('stock-check.md')).toBe('Stock check');
  });

  test('rejects a file with no instructions', () => {
    expect(() => parseSkillMarkdown('empty.md', '---\nname: Empty\n---\n')).toThrow(SkillImportError);
  });

  test('rejects an unsupported extension', () => {
    expect(() => parseSkillUpload('skills.txt', strToU8('hello'))).toThrow(SkillImportError);
  });
});

describe('skill ZIP parsing', () => {
  test('imports every Markdown file and ignores the rest', () => {
    const zip = archive({
      'refunds.md': '# Refund policy\n\nSeven day returns.',
      'orders.md': '# Order lookup\n\nAsk for the order number.',
      'notes.txt': 'ignored',
      '__MACOSX/._refunds.md': 'binary junk',
      '.hidden/secret.md': '# Hidden\n\nShould not import.',
    });
    const result = parseSkillZip(zip, 'skills.zip');
    expect(result.skills.map((skill) => skill.name).sort()).toEqual(['Order lookup', 'Refund policy']);
    expect(result.warnings).toHaveLength(0);
  });

  test('names a folder-style SKILL.md after its folder', () => {
    const zip = archive({ 'order-lookup/SKILL.md': '# Whatever\n\nLook up the order.' });
    const [skill] = parseSkillZip(zip, 'skills.zip').skills;
    expect(skill.name).toBe('Order lookup');
    expect(skill.source).toBe('order-lookup/SKILL.md');
  });

  test('disambiguates duplicate names', () => {
    const zip = archive({
      'one/support.md': '# Support\n\nFirst copy.',
      'two/support.md': '# Support\n\nSecond copy.',
    });
    const names = parseSkillZip(zip, 'skills.zip').skills.map((skill) => skill.name);
    expect(names).toEqual(['Support', 'Support (2)']);
  });

  test('skips empty files but keeps the usable skills', () => {
    const zip = archive({ 'empty.md': '   ', 'real.md': '# Real\n\nDo the thing.' });
    const result = parseSkillZip(zip, 'skills.zip');
    expect(result.skills).toHaveLength(1);
    expect(result.warnings[0]).toContain('Skipped empty file empty.md');
  });

  test('rejects a ZIP with no Markdown', () => {
    expect(() => parseSkillZip(archive({ 'readme.txt': 'nope' }), 'skills.zip')).toThrow(
      'no Markdown',
    );
  });

  test('rejects a corrupt ZIP', () => {
    expect(() => parseSkillZip(strToU8('not a zip'), 'skills.zip')).toThrow(/ZIP/);
  });

  test('rejects a ZIP that expands past the text limit', () => {
    const big = `# Big\n\n${'x'.repeat(MAX_SKILL_UNCOMPRESSED_BYTES + 1)}`;
    expect(() => parseSkillZip(archive({ 'big.md': big }), 'skills.zip')).toThrow('2 MB');
  });
});
