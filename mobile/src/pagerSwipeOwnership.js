// Keep ownership for the whole touch sequence. A native ScrollView cancels
// React touch responders when scrolling starts, so clearing this on touchCancel
// would let the outer pager steal the very same drag halfway through.
export function createPagerSwipeOwnership() {
  let carouselOwnsTouch = false;
  return {
    beginTouch(activeTouchCount = 1) {
      // A second finger must not hand an existing carousel drag to the pager.
      if (activeTouchCount <= 1) carouselOwnsTouch = false;
    },
    claimCarousel() {
      carouselOwnsTouch = true;
    },
    canSwipePage() {
      return !carouselOwnsTouch;
    }
  };
}
