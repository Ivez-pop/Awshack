import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadText } from '../src/download';

describe('downloadText', () => {
  afterEach(() => vi.restoreAllMocks());
  it('hands the text to the browser as a named file and cleans up', async () => {
    let blob: Blob | undefined;
    const create = vi.fn((b: Blob) => { blob = b; return 'blob:x'; });
    Object.assign(URL, { createObjectURL: create, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { expect(this.download).toBe('a.csv'); expect(this.href).toBe('blob:x'); });
    downloadText('a.csv', 'x,y\r\n1,2\r\n');
    expect(click).toHaveBeenCalledOnce();
    expect(await blob!.text()).toBe('x,y\r\n1,2\r\n');
    expect(blob!.type).toContain('text/csv');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
    expect(document.querySelector('a[download]')).toBeNull();
  });
});
