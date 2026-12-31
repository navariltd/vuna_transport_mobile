import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { Keyboard, TextInput, type NativeScrollEvent, type NativeSyntheticEvent, type ScrollViewInstance } from 'react-native';

/** Move only when the active input falls outside the usable scroll viewport. */
export function keyboardScrollTarget(offset: number, inputTop: number, inputHeight: number, viewportTop: number, viewportBottom: number) {
  const top = viewportTop + 16;
  const bottom = viewportBottom - 24;
  if (bottom <= top) return offset;
  if (inputHeight > bottom - top || inputTop < top) return Math.max(0, offset + inputTop - top);
  if (inputTop + inputHeight > bottom) return Math.max(0, offset + inputTop + inputHeight - bottom);
  return offset;
}

export function useKeyboardScroll(scroll: RefObject<ScrollViewInstance | null>) {
  const offset = useRef(0);
  const focusWithin = useRef(false);
  const frame = useRef<number | null>(null);
  const ensureVisible = useCallback(() => {
    const input = TextInput.State.currentlyFocusedInput();
    const viewport = scroll.current;
    if (!focusWithin.current || !input || !viewport) return;
    viewport.measureInWindow((_x, top, _width, height) => {
      input.measureInWindow((_inputX, inputTop, _inputWidth, inputHeight) => {
        if (!focusWithin.current || TextInput.State.currentlyFocusedInput() !== input || scroll.current !== viewport) return;
        const keyboard = Keyboard.metrics();
        const bottom = keyboard?.height ? Math.min(top + height, keyboard.screenY) : top + height;
        const target = keyboardScrollTarget(offset.current, inputTop, inputHeight, top, bottom);
        if (Math.abs(target - offset.current) > 1) viewport.scrollTo({ y: target, animated: true });
      });
    });
  }, [scroll]);
  const schedule = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => { frame.current = null; ensureVisible(); });
  }, [ensureVisible]);
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', schedule);
    const changed = Keyboard.addListener('keyboardDidChangeFrame', schedule);
    return () => {
      shown.remove(); changed.remove();
      focusWithin.current = false;
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, [schedule]);
  return {
    onFocusCapture: () => { focusWithin.current = true; schedule(); },
    onBlurCapture: () => { focusWithin.current = false; },
    onLayout: schedule,
    onContentSizeChange: schedule,
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = event.nativeEvent.contentOffset.y; },
    scrollEventThrottle: 16,
  };
}
