import Foundation
import LocalAuthentication

protocol Unlocker {
    func unlock() async -> Bool
}

/// Face ID or Touch ID, with the phone's passcode as the fallback.
struct DeviceUnlocker: Unlocker {
    func unlock() async -> Bool {
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            // A phone without a passcode has nothing to ask for. Anything else keeps the app locked.
            return (error as? LAError)?.code == .passcodeNotSet
        }
        return (try? await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: "Open Orchestra")) ?? false
    }
}

#if DEBUG && targetEnvironment(simulator)
/// Stands in for Face ID in the simulator tests, which can't show a face. Says no the first time. Not in an app for a phone.
final class TestUnlocker: Unlocker {
    private var asked = false

    func unlock() async -> Bool {
        defer { asked = true }
        return asked
    }
}
#endif
