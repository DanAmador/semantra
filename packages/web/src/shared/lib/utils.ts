import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** The named text sizes of `tailwind.config.cjs` (one scale, design.md). */
export const TEXT_SIZES = ['2xs', 'xs', 'caption', 'sm', 'base', 'lg', 'xl', '2xl', '3xl'];

const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: TEXT_SIZES }] } },
});

export const cn = (...inputs: ClassValue[]) => {
  return twMerge(clsx(inputs));
};
