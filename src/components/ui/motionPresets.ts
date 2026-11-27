import type { HTMLMotionProps } from 'motion/react';

/** Fundo escuro dos modais: aparece e some com fade */
export const backdropMotion: HTMLMotionProps<'div'> = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0 },
  transition: { duration: 0.15, ease: 'easeOut' },
};

/** Painel do modal: leve zoom ao abrir e ao fechar */
export const panelMotion: HTMLMotionProps<'div'> = {
  initial: { opacity: 0, y: 4, scale: 0.98 },
  animate: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: 4, scale: 0.98 },
  transition: { duration: 0.15, ease: 'easeOut' },
};

/** Toasts: sobem ao entrar e descem ao sair */
export const toastMotion: HTMLMotionProps<'div'> = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: 8 },
  transition: { duration: 0.18, ease: 'easeOut' },
};
