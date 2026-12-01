const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const babel = require('@babel/core');
const parser = require('@babel/parser');
const traverse = require('@babel/traverse').default;

const mobile = path.resolve(__dirname, '..');
const ownershipSource = fs.readFileSync(path.join(mobile, 'src/pagerSwipeOwnership.js'), 'utf8');
const { createPagerSwipeOwnership } = vm.runInNewContext(
  `${ownershipSource.replace('export function', 'function')}\n({ createPagerSwipeOwnership })`
);
const appSource = fs.readFileSync(path.join(mobile, 'App.js'), 'utf8');
const ast = parser.parse(appSource, { sourceType: 'module', plugins: ['jsx'] });
const handlers = {};
let rails = 0;
traverse(ast, {
  ObjectProperty(p) {
    if (!p.findParent(parent => parent.isFunctionDeclaration() && parent.node.id.name === 'LegacySwipeableRootTabs')) return;
    if (['onStartShouldSetPanResponderCapture', 'onMoveShouldSetPanResponderCapture'].includes(p.node.key.name)) {
      handlers[p.node.key.name] = appSource.slice(p.node.value.start, p.node.value.end);
    }
  },
  JSXOpeningElement({ node }) {
    if (!node.attributes.some(attr => attr.type === 'JSXSpreadAttribute' && attr.argument.name === 'horizontalScrollProps')) return;
    assert.equal(node.name.name, 'PagerAwareHorizontalScrollView', 'Every nested horizontal rail must mark its touch ownership');
    rails += 1;
  }
});
assert.equal(rails, 14);
assert.equal(Object.keys(handlers).length, 2, 'Exercise the real outer pager capture callbacks');

const componentCode = babel.transformFileSync(path.join(mobile, 'src/PagerAwareHorizontalScrollView.js'), {
  configFile: false,
  babelrc: false,
  plugins: [require.resolve('@babel/plugin-transform-react-jsx'), require.resolve('@babel/plugin-transform-modules-commonjs')]
}).code;

let sequences = 0;
for (const activeIndex of [0, 1, 2, 3, 4]) {
  const ownership = createPagerSwipeOwnership();
  const context = {
    swipeOwnership: ownership,
    activeIndex,
    LOOKMEFY_ROOT_TAB_ORDER: ['home', 'shop', 'search', 'ai-stylist', 'closet']
  };
  const start = vm.runInNewContext(`(${handlers.onStartShouldSetPanResponderCapture})`, context);
  const move = vm.runInNewContext(`(${handlers.onMoveShouldSetPanResponderCapture})`, context);
  const exports = {};
  const React = {
    createContext: () => ({}),
    useContext: () => ownership,
    forwardRef: render => render,
    createElement: (type, props) => ({ type, props })
  };
  vm.runInNewContext(componentCode, {
    exports, React,
    require: name => name === 'react' ? React : { ScrollView: 'ScrollView' }
  });
  let forwardedTouches = 0;
  const scrollRef = {};
  const carousel = exports.default({ horizontal: true, onTouchStart: () => forwardedTouches++ }, scrollRef);
  assert.equal(carousel.props.ref, scrollRef);
  const down = count => ({ nativeEvent: { touches: Array(count).fill({}) } });

  for (let repeat = 0; repeat < 20; repeat++) {
    assert.equal(start(down(1)), false, 'Touch down must not swallow product or heart taps');
    carousel.props.onTouchStart(down(1));
    for (const dx of [-420, -180, -6, 6, 180, 420]) {
      assert.equal(move({}, { dx, dy: 0, numberActiveTouches: 1 }), false, 'A carousel drag must never move its parent page, including fast/edge drags');
    }
    // Native scroll recognition can cancel the React touch stream. There is
    // deliberately no end/cancel release that could transfer this live drag.
    assert.equal(carousel.props.onTouchCancel, undefined);
    assert.equal(carousel.props.onTouchEnd, undefined);
    start(down(2));
    assert.equal(move({}, { dx: -300, dy: 1, numberActiveTouches: 2 }), false);
    assert.equal(move({}, { dx: -300, dy: 1, numberActiveTouches: 1 }), false);

    // The very next touch outside the row must restore normal page swiping.
    start(down(1));
    const direction = activeIndex === 4 ? 1 : -1;
    assert.equal(move({}, { dx: 100 * direction, dy: 1, numberActiveTouches: 1 }), true);
    assert.equal(move({}, { dx: 3, dy: 100, numberActiveTouches: 1 }), false, 'Vertical scrolling stays with the screen');
    assert.equal(move({}, { dx: 100 * direction, dy: 1, numberActiveTouches: 2 }), false);
    sequences++;
  }
  assert.equal(forwardedTouches, 20, 'Preserve the caller touch handler');
  start(down(1));
  exports.default({ horizontal: true, scrollEnabled: false }, null).props.onTouchStart(down(1));
  assert.equal(ownership.canSwipePage(), true, 'A disabled row does not capture page gestures');
}
console.log(`PASS ${sequences} repeated carousel/page touch sequences across all five tabs`);
console.log('PASS fast drags, both directions, cancellation, second finger, vertical scroll and next-gesture recovery');
console.log(`PASS all ${rails} horizontal rails use ownership-aware scrolling; refs and touch callbacks preserved`);
