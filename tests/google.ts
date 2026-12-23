/** Answers like Google Fonts, for every font but "No Such …"; both weights share one file, as with variable fonts. */
export function fakeGoogle(calls: string[] = []): typeof fetch {
  const face = (family: string, subset: string, weight: number) => `/* ${subset} */
@font-face {
  font-family: '${family}';
  font-weight: ${weight};
  src: url(https://fonts.gstatic.com/s/${family.replaceAll(' ', '').toLowerCase()}/${subset}.woff2) format('woff2');
  unicode-range: U+${subset === 'latin' ? '0000-00FF' : '0100-02BA'};
}
`;
  return (async (input: string) => {
    calls.push(String(input));
    const url = new URL(input);
    if (url.hostname !== 'fonts.googleapis.com') return new Response(`font ${input}`);
    const family = url.searchParams.get('family')!.split(':')[0]!;
    if (family.startsWith('No Such')) return new Response('', { status: 400 });
    return new Response([400, 700].flatMap((weight) => [face(family, 'latin-ext', weight), face(family, 'latin', weight)]).join(''));
  }) as unknown as typeof fetch;
}

export const offline = (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
