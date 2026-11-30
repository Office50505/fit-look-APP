import { createContext, forwardRef, useContext } from 'react';
import { ScrollView } from 'react-native';

export const PagerSwipeOwnershipContext = createContext(null);

// Use the ordinary ScrollView and preserve its native scrolling, momentum,
// vertical parent scrolling, and child button presses. Only mark the initial
// touch so the outer JS tab PanResponder will decline this gesture.
export default forwardRef(function PagerAwareHorizontalScrollView({ onTouchStart, ...props }, ref) {
  const ownership = useContext(PagerSwipeOwnershipContext);
  return (
    <ScrollView
      {...props}
      ref={ref}
      onTouchStart={(event) => {
        if (props.scrollEnabled !== false) ownership?.claimCarousel();
        onTouchStart?.(event);
      }}
    />
  );
});
