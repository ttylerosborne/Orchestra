import SwiftUI

// The Jam colors from src/app/globals.css, which the icon and launch screen use too.
extension Color {
    static let ground = Color(red: 0xED / 255, green: 0xE6 / 255, blue: 0xFF / 255)
    static let ink = Color(red: 0x1C / 255, green: 0x15 / 255, blue: 0x30 / 255)
    static let sun = Color(red: 0xFF / 255, green: 0xC9 / 255, blue: 0x3C / 255)
}

struct BigButton: ButtonStyle {
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.headline)
            .foregroundStyle(Color.ink)
            .frame(maxWidth: .infinity, minHeight: 50)
            .background(Color.sun, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.ink, lineWidth: 2))
            .opacity(enabled ? (configuration.isPressed ? 0.7 : 1) : 0.4)
    }
}

/// Looks like the launch screen, so opening the app is one still picture until Today is there.
struct StartingView: View {
    var body: some View {
        Color.ground
            .overlay(Image("Splash"))
            .ignoresSafeArea()
            .accessibilityElement()
            .accessibilityLabel("Orchestra")
    }
}

/// A way out if nothing has come after a while.
struct SlowStart: View {
    let model: AppModel
    @State private var slow = false

    var body: some View {
        ZStack {
            Color.clear.frame(height: 1) // something that appears, so the task below starts
            if slow {
                Button("Try again") { model.retry() }
                    .buttonStyle(BigButton())
                    .padding(32)
            }
        }
        .task {
            try? await Task.sleep(nanoseconds: 20_000_000_000)
            if !Task.isCancelled { slow = true }
        }
    }
}

struct SignInView: View {
    @ObservedObject var model: AppModel
    let note: String?

    @State private var password = ""
    @State private var name = UIDevice.current.name
    @FocusState private var typing: Bool

    private var ready: Bool {
        !password.isEmpty && !name.trimmingCharacters(in: .whitespaces).isEmpty && !model.signingIn
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image("Splash")
                    .accessibilityHidden(true)
                    .frame(maxWidth: .infinity)
                Text("Orchestra")
                    .font(.largeTitle.bold())
                    .accessibilityAddTraits(.isHeader)
                Text(note ?? "Sign in once. After that, Face ID opens it.")
                VStack(alignment: .leading, spacing: 6) {
                    Text("Password").font(.subheadline.bold())
                    SecureField("", text: $password)
                        .textContentType(.password)
                        .submitLabel(.go)
                        .focused($typing)
                        .onSubmit(submit)
                        .modifier(FieldLook())
                        .accessibilityLabel("Password")
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text("Name for this iPhone").font(.subheadline.bold())
                    TextField("", text: $name)
                        .submitLabel(.done)
                        .modifier(FieldLook())
                        .accessibilityLabel("Name for this iPhone")
                    Text("Settings and history call it this.").font(.footnote)
                }
                if let error = model.signInError {
                    Text(error).font(.callout.bold()).accessibilityIdentifier("sign-in-error")
                }
                Button(action: submit) {
                    if model.signingIn { ProgressView().tint(.ink) } else { Text("Sign in") }
                }
                .buttonStyle(BigButton())
                .disabled(!ready)
            }
            .padding(24)
            .frame(maxWidth: 480)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(Color.ink)
        .background(Color.ground.ignoresSafeArea())
    }

    private func submit() {
        guard ready else { return }
        typing = false
        // The server takes 60 characters at most.
        model.signIn(password: password, name: String(name.trimmingCharacters(in: .whitespaces).prefix(60)))
    }
}

private struct FieldLook: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(.horizontal, 14)
            .frame(minHeight: 50)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Color.ink, lineWidth: 2))
    }
}

struct ProblemView: View {
    @ObservedObject var model: AppModel
    let problem: AppModel.Problem

    var body: some View {
        VStack(spacing: 16) {
            Spacer()
            Image("Splash").accessibilityHidden(true)
            Text(problem.title).font(.title.bold()).accessibilityAddTraits(.isHeader)
            Text(problem.detail)
            Spacer()
            Button("Try again") { model.retry() }.buttonStyle(BigButton())
            if problem.canGoBack {
                Button("Back to the page") { model.goBack() }
                    .font(.headline)
                    .frame(minHeight: 44)
            }
        }
        .multilineTextAlignment(.center)
        .foregroundStyle(Color.ink)
        .padding(24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.ground.ignoresSafeArea())
    }
}
