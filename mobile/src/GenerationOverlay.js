import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Image, StyleSheet, Text, View } from 'react-native';

const orbTexture = require('../assets/generation-orb-silver.png');
const orbLight = require('../assets/generation-orb-light-silver.png');
const haloTexture = require('../assets/generation-halo-silver.png');
const atmosphereTexture = require('../assets/generation-atmosphere-silver.png');
const starTexture = require('../assets/generation-star-white.png');
const dust = Array.from({ length: 22 }, (_, index) => ({
  x: 6 + ((index * 37) % 88), y: 8 + ((index * 23) % 70),
  size: index % 5 === 0 ? 3 : 1.5, duration: 4000 + (index % 4) * 1000,
  offset: index * 410
}));
const rings = [
  { angle: '-30deg', flatten: 0.42, scale: 0.84, duration: 8000, opacity: 1, reverse: false },
  { angle: '42deg', flatten: 0.55, scale: 0.96, duration: 10000, opacity: 0.65, reverse: true },
  { angle: '-75deg', flatten: 0.65, scale: 1.08, duration: 13000, opacity: 0.35, reverse: false }
];
const ease = Easing.bezier(0.42, 0, 0.58, 1);
const clamp = (min, value, max) => Math.max(min, Math.min(value, max));

// Fill only the media parent. Keep this component mounted while idle so a new
// successful result can fade through the same visual without a mount flash.
export default memo(function GenerationOverlay({ active = false, failed = false, resultKey = '', text = 'Generating try-on' }) {
  const [revealing, setRevealing] = useState(false);
  const wasActive = useRef(false);
  const previousResult = useRef(resultKey);
  const lastText = useRef(text);
  const cycle = useRef(0);
  useLayoutEffect(() => {
    if (active) {
      if (!wasActive.current) {
        previousResult.current = resultKey;
        cycle.current += 1;
      }
      wasActive.current = true;
      lastText.current = text;
      setRevealing(false);
    } else if (wasActive.current) {
      wasActive.current = false;
      setRevealing(Boolean(!failed && resultKey && resultKey !== previousResult.current));
    } else if (failed) {
      setRevealing(false);
    }
  }, [active, failed, resultKey, text]);
  const finishing = !active && wasActive.current && !failed && resultKey && resultKey !== previousResult.current;
  if (failed || (!active && !revealing && !finishing)) return null;
  const revealCycle = cycle.current;
  return <GenerationVisual
    active={active}
    text={active ? text : lastText.current}
    onRevealEnd={() => {
      if (!wasActive.current && cycle.current === revealCycle) setRevealing(false);
    }}
  />;
});

// Native clocks continue through the result fade and interrupted requests.
function useClock(duration, running, alternating = false) {
  const value = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!running) return undefined;
    const timing = (toValue) => Animated.timing(value, {
      toValue, duration, easing: alternating ? ease : Easing.linear,
      useNativeDriver: true, isInteraction: false
    });
    const animation = Animated.loop(alternating ? Animated.sequence([timing(1), timing(0)]) : timing(1));
    animation.start();
    return () => animation.stop();
  }, [duration, running, alternating, value]);
  return value;
}

function MagicRing({ ring, size, running }) {
  const rotation = useClock(ring.duration, running);
  const diameter = size * ring.scale;
  return (
    <View style={[s.ringPlacement, { left: (size - diameter) / 2, top: (size - diameter) / 2, width: diameter, height: diameter, opacity: ring.opacity, transform: [{ rotate: ring.angle }] }]}>
      <View style={[s.fill, { transform: [{ scaleY: ring.flatten }] }]}>
        <Animated.View style={[s.ring, { borderRadius: diameter / 2, transform: [{ rotate: rotation.interpolate({ inputRange: [0, 1], outputRange: ring.reverse ? ['360deg', '0deg'] : ['0deg', '360deg'] }) }] }]}>
          <View style={s.ringDot} />
        </Animated.View>
      </View>
    </View>
  );
}

function MagicDust({ dot, clock, reduceMotion }) {
  // CSS negative delays become phase offsets in shared native clocks.
  const curves = useMemo(() => {
    const inputRange = Array.from({ length: 33 }, (_, i) => i / 32);
    const wave = inputRange.map((t) => {
      const phase = (t + dot.offset / dot.duration) % 1;
      return ease(phase < 0.5 ? phase * 2 : (1 - phase) * 2);
    });
    return {
      opacity: clock.interpolate({ inputRange, outputRange: wave.map(t => 0.15 + t * 0.7) }),
      x: clock.interpolate({ inputRange, outputRange: wave.map(t => t * 5) }),
      y: clock.interpolate({ inputRange, outputRange: wave.map(t => 10 - t * 22) })
    };
  }, [clock, dot]);
  return <Animated.View style={[s.dot, {
    left: `${dot.x}%`, top: `${dot.y}%`, width: dot.size, height: dot.size,
    opacity: reduceMotion ? 0.5 : curves.opacity,
    transform: reduceMotion ? [] : [{ translateX: curves.x }, { translateY: curves.y }]
  }]} />;
}

function GenerationVisual({ active, text, onRevealEnd }) {
  const [bounds, setBounds] = useState({ width: 300, height: 360 });
  const [reduceMotion, setReduceMotion] = useState(true);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const reveal = useRef(new Animated.Value(0)).current;
  const onRevealEndRef = useRef(onRevealEnd);
  onRevealEndRef.current = onRevealEnd;
  const running = foreground && !reduceMotion;
  const halo = useClock(4600, running, true);
  const orb = useClock(5000, running, true);
  const shine = useClock(9000, running);
  const atmosphere = useClock(9000, running, true);
  const dustFour = useClock(4000, running);
  const dustFive = useClock(5000, running);
  const dustSix = useClock(6000, running);
  const dustSeven = useClock(7000, running);
  const dustClocks = [dustFour, dustFive, dustSix, dustSeven];

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((value) => { if (alive) setReduceMotion(value); }).catch(() => {});
    const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);
    const appState = AppState.addEventListener('change', (value) => setForeground(value === 'active'));
    return () => { alive = false; motion.remove(); appState.remove(); };
  }, []);

  // Restore the cover before paint if a new request interrupts a result reveal.
  useLayoutEffect(() => {
    if (active) { reveal.stopAnimation(); reveal.setValue(0); }
  }, [active, reveal]);
  useEffect(() => {
    if (active) return undefined;
    if (reduceMotion) { onRevealEndRef.current(); return undefined; }
    const animation = Animated.timing(reveal, {
      toValue: 1, duration: 680, easing: Easing.inOut(Easing.cubic), useNativeDriver: true, isInteraction: false
    });
    animation.start(({ finished }) => { if (finished) onRevealEndRef.current(); });
    return () => animation.stop();
  }, [active, reduceMotion, reveal]);

  const compact = bounds.width < 120 || bounds.height < 160;
  const size = Math.max(1, Math.min(bounds.width * 0.66, bounds.height * 0.62, 290));
  const sphere = size * 0.42;
  const title = /video/i.test(text) ? 'Bringing your look to life' : 'Creating your look';
  const copyGap = clamp(4, bounds.width * 0.017, 9);
  return (
    <Animated.View
      testID="generation-overlay"
      pointerEvents="auto"
      accessible accessibilityRole="progressbar" accessibilityState={{ busy: active }}
      accessibilityLabel={active ? `${title}. This can take a moment.` : 'Your look is ready'} accessibilityLiveRegion="polite"
      onStartShouldSetResponder={() => true}
      onLayout={({ nativeEvent: { layout } }) => setBounds((current) => current.width === layout.width && current.height === layout.height ? current : layout)}
      style={[s.cover, { gap: compact ? 0 : bounds.height * 0.05, opacity: reveal.interpolate({ inputRange: [0, 0.15, 1], outputRange: [1, 1, 0] }) }]}
    >
      <Animated.Image pointerEvents="none" source={atmosphereTexture} resizeMode="stretch" style={[s.atmosphere, {
        transform: [
          { translateX: atmosphere.interpolate({ inputRange: [0, 1], outputRange: [-bounds.width * 0.042, bounds.width * 0.056] }) },
          { translateY: atmosphere.interpolate({ inputRange: [0, 1], outputRange: [-bounds.height * 0.028, bounds.height * 0.042] }) },
          { scale: atmosphere.interpolate({ inputRange: [0, 1], outputRange: [1, 1.12] }) }
        ]
      }]} />
      <View pointerEvents="none" style={s.fill}>
        {dust.map((dot, i) => <MagicDust key={i} dot={dot} clock={dustClocks[i % 4]} reduceMotion={reduceMotion} />)}
      </View>
      <View pointerEvents="none" style={[s.art, { width: size, height: size }]}>
        <Animated.Image source={haloTexture} resizeMode="contain" style={[s.halo, {
          opacity: reduceMotion ? 1 : halo.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1] }),
          transform: [{ scale: reduceMotion ? 1 : halo.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1.15] }) }]
        }]} />
        {rings.map((ring, i) => <MagicRing key={i} ring={ring} size={size} running={running} />)}
        <Animated.View style={[s.sphereShadow, { width: sphere, height: sphere, borderRadius: sphere / 2,
          transform: reduceMotion ? [] : [
            { translateY: orb.interpolate({ inputRange: [0, 1], outputRange: [sphere * 0.02, -sphere * 0.04] }) },
            { scale: orb.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.04] }) }
          ]
        }]}>
          <View style={[s.sphereClip, { borderRadius: sphere / 2 }]}>
            <Image source={orbTexture} resizeMode="contain" style={s.texture} />
            <Animated.Image source={orbLight} resizeMode="stretch" style={[s.orbLight, { transform: [{ rotate: shine.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }]} />
            <Image source={starTexture} resizeMode="stretch" style={s.star} />
          </View>
        </Animated.View>
      </View>
      {!compact && <View pointerEvents="none" style={[s.copy, { gap: copyGap, paddingBottom: bounds.width * 0.04 }]}>
        <Text style={[s.eyebrow, { fontSize: clamp(6, bounds.width * 0.026, 9) }]} maxFontSizeMultiplier={1.3}>LOOKMEFY STUDIO</Text>
        <Text style={[s.title, { fontSize: clamp(10, bounds.width * 0.044, 19), lineHeight: clamp(10, bounds.width * 0.044, 19) * 1.35 }]} maxFontSizeMultiplier={1.4}>{title}</Text>
        <Text style={[s.hint, { fontSize: clamp(8, bounds.width * 0.033, 12), lineHeight: clamp(8, bounds.width * 0.033, 12) * 1.4 }]} maxFontSizeMultiplier={1.4}>This can take a moment</Text>
      </View>}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 40, elevation: 40, overflow: 'hidden', backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' },
  fill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  atmosphere: { position: 'absolute', left: '-20%', top: '-20%', width: '140%', height: '140%' },
  dot: { position: 'absolute', borderRadius: 4, backgroundColor: '#e5e5e5', shadowColor: '#fff', shadowRadius: 2.5, shadowOpacity: 0.45, shadowOffset: { width: 0, height: 0 } },
  art: { alignItems: 'center', justifyContent: 'center' },
  halo: { position: 'absolute', left: '-25%', top: '-25%', width: '150%', height: '150%' },
  ringPlacement: { position: 'absolute' },
  ring: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderWidth: 1, borderColor: 'rgba(220,220,220,0.18)', borderTopColor: 'rgba(255,255,255,0.85)', borderRightColor: 'rgba(210,210,210,0.45)', shadowColor: '#fff', shadowRadius: 5, shadowOpacity: 0.12, shadowOffset: { width: 0, height: -2 } },
  ringDot: { position: 'absolute', top: '14%', right: '13%', width: 5, height: 5, borderRadius: 2.5, backgroundColor: '#f5f5f5', shadowColor: '#fff', shadowRadius: 7, shadowOpacity: 0.6, shadowOffset: { width: 0, height: 0 } },
  sphereShadow: { shadowColor: '#d2d2d2', shadowRadius: 14, shadowOpacity: 0.16, shadowOffset: { width: 0, height: 0 } },
  sphereClip: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, overflow: 'hidden' },
  texture: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, width: '100%', height: '100%' },
  orbLight: { position: 'absolute', left: '-30%', top: '-30%', width: '160%', height: '160%' },
  star: { position: 'absolute', left: '41%', top: '34%', width: '20%', height: '30%', opacity: 0.9 },
  copy: { alignItems: 'center', width: '88%' },
  eyebrow: { letterSpacing: 1.8, color: '#a3a3a3', fontWeight: '600', textAlign: 'center' },
  title: { color: '#f5f5f5', fontWeight: '500', textAlign: 'center' },
  hint: { color: '#a3a3a3', textAlign: 'center' }
});
