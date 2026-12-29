import { weeklyIllustration } from './weekly-illustration';

describe('Sarah weekly illustration', () => {
  const note = { transcription: '今天', moods: null, nvc: null };
  it.each([
    ['旅行高光', [8, 16]],
    ['赶 deadline', [6, 19]],
    ['有点委屈', [2, 4]],
    ['不开心', [2, 4]],
    ['平静书写', [3, 13]],
  ] as const)('uses %s as a fallback when labels are missing', (transcription, images) => {
    expect(images).toContain(weeklyIllustration([{ ...note, transcription }]));
  });

  it('counts a theme once per record and prefers mood tags over text', () => {
    expect([2, 4]).toContain(weeklyIllustration([
      { ...note, moods: ['温暖', '开心'], nvc: { feelings: ['开心'] } },
      { ...note, transcription: '旅行', nvc: { feelings: [{ feeling: '委屈' }] } },
      { ...note, nvc: { feelings: [{ label: '难过' }] } },
    ]));
    expect(weeklyIllustration([note])).toBeUndefined();
  });
});
