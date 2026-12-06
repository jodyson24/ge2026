export function photoUrl(name: string, width: 480 | 864 = 864): string {
  return `/photos/${name}-${width}.webp`;
}
