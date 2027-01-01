import Combine
import SwiftUI

/// The lock, and what the app switcher shows. A window of its own, so it also covers an open file or a menu.
@MainActor final class CoverWindow {
    private var window: UIWindow?
    private var watching: AnyCancellable?
    private weak var keyWindow: UIWindow?

    init(model: AppModel) {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.rootViewController = UIHostingController(rootView: CoverView(model: model).preferredColorScheme(.light))
        window.accessibilityViewIsModal = true
        self.window = window
        watching = model.$locked.combineLatest(model.$covered).sink { [weak self, weak window] locked, covered in
            if locked {
                // Put the keyboard away, or it would stay on top of the lock.
                scene.windows.forEach { $0.endEditing(true) }
            }
            window?.isHidden = !(locked || covered)
            // Keys from a Bluetooth keyboard go to the key window, which must not be the page behind the lock.
            if locked, window?.isKeyWindow == false {
                self?.keyWindow = scene.keyWindow
                window?.makeKey()
            } else if !locked, window?.isKeyWindow == true {
                (self?.keyWindow ?? scene.windows.first { $0 !== window })?.makeKey()
            }
        }
    }
}

private struct CoverView: View {
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack {
            StartingView()
            if model.locked, !model.covered {
                VStack {
                    Spacer()
                    Button("Unlock") { model.unlock() }
                        .buttonStyle(BigButton())
                        .padding(32)
                }
            }
        }
    }
}
