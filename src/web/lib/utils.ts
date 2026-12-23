import { clsx, type ClassValue } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'border-w': ['border-stroke'],
      'border-w-t': ['border-t-stroke'],
      'border-w-b': ['border-b-stroke'],
      'divide-y': ['divide-stroke'],
      rounded: ['rounded-control', 'rounded-container', 'rounded-sheet'],
      'rounded-t': ['rounded-t-sheet'],
      shadow: ['shadow-float', 'shadow-bar', 'shadow-sheet'],
    },
  },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
