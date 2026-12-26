import {
  buildPageExportBaseName,
  buildZipExportName,
  formatExportDate,
  sanitizeDownloadFilename,
  sanitizeFilenameSegment,
} from './exportNaming.ts';

describe('exportNaming', () => {
  it('formats export dates as dd-mm-yyyy', () => {
    expect(formatExportDate(new Date('2026-04-22T15:30:00Z'))).toBe('22-04-2026');
  });

  it('sanitizes filename segments without stripping normal spaces', () => {
    expect(sanitizeFilenameSegment('  Circuit/System  ')).toBe('Circuit-System');
    expect(sanitizeFilenameSegment('   ')).toBe('untitled');
  });

  it('strips leading dots, guards Windows reserved names, and caps length', () => {
    expect(sanitizeFilenameSegment('...secret')).toBe('secret');
    expect(sanitizeFilenameSegment('..')).toBe('untitled');
    expect(sanitizeFilenameSegment('CON')).toBe('_CON');
    expect(sanitizeFilenameSegment('nul')).toBe('_nul');
    expect(sanitizeFilenameSegment('PRN.txt')).toBe('_PRN.txt');
    expect(sanitizeFilenameSegment('aux')).toBe('_aux');
    expect(sanitizeFilenameSegment('a'.repeat(150)).length).toBe(80);
    expect(sanitizeDownloadFilename('CON.figmii')).toBe('_CON.figmii');
    expect(sanitizeDownloadFilename('../../evil.html')).toBe('-..-evil.html');
  });

  it('builds page and zip names with the expected prefix order', () => {
    const date = new Date('2026-04-22T15:30:00Z');

    expect(buildPageExportBaseName('Circuit', 'Page One', date)).toBe('Circuit_Page One_22-04-2026');
    expect(buildZipExportName('Circuit', date)).toBe('Circuit_export_22-04-2026.zip');
  });
});
