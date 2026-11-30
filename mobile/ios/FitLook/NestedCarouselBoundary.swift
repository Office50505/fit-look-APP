import UIKit
import React

/// Gives a horizontal carousel priority over the horizontal pager containing it.
/// UIKit owns the entire gesture, including cancellation and edge bouncing; no
/// JS round trip, extra pan recognizer, or temporary scrollEnabled lock is needed.
@objc(NestedCarouselBoundaryView)
final class NestedCarouselBoundaryView: UIView {
  private let dependencies = NSMapTable<UIGestureRecognizer, NSHashTable<UIGestureRecognizer>>(
    keyOptions: .weakMemory,
    valueOptions: .strongMemory
  )

  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let target = super.hitTest(point, with: event)
    guard let target else { return nil }

    // Hit-testing happens before recognizers receive the first touch. Walk
    // only its actual ancestor chain, so adjacent cards/rows cannot take over.
    var current: UIView? = target
    var carouselPan: UIPanGestureRecognizer?
    while let view = current, view !== self {
      if let scrollView = view as? UIScrollView,
        scrollView.isScrollEnabled,
        scrollView.bounds.width > 0,
        scrollView.alwaysBounceHorizontal || scrollView.contentSize.width > scrollView.bounds.width + 1 {
        let pan = scrollView.panGestureRecognizer
        if let carouselPan {
          givePriority(to: carouselPan, over: pan)
        } else {
          carouselPan = pan
        }
      }
      current = view.superview
    }
    return target
  }

  private func givePriority(to carousel: UIPanGestureRecognizer, over pager: UIPanGestureRecognizer) {
    guard carousel !== pager else { return }
    let children: NSHashTable<UIGestureRecognizer>
    if let registered = dependencies.object(forKey: pager) {
      children = registered
    } else {
      children = NSHashTable<UIGestureRecognizer>.weakObjects()
      dependencies.setObject(children, forKey: pager)
    }
    guard !children.contains(carousel) else { return }
    pager.require(toFail: carousel)
    children.add(carousel)
  }
}

@objc(NestedCarouselBoundaryManager)
final class NestedCarouselBoundaryManager: RCTViewManager {
  override static func requiresMainQueueSetup() -> Bool { true }

  override func view() -> UIView! {
    NestedCarouselBoundaryView()
  }
}
