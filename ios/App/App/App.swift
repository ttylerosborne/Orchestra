import SwiftUI

@main
struct OrchestraApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var appDelegate
    @StateObject private var model = AppModel.live()

    var body: some Scene {
        WindowGroup {
            RootView(model: model)
        }
    }
}

/// The web screens, with the app's own screens on top when there is something else to show.
struct RootView: View {
    @ObservedObject var model: AppModel
    @Environment(\.scenePhase) private var phase
    @State private var cover: CoverWindow?

    var body: some View {
        ZStack {
            if model.showsWeb {
                WebScreen(model: model)
                    .ignoresSafeArea()
                    .accessibilityHidden(model.screen != .web)
            }
            switch model.screen {
            case .starting: StartingView().overlay(alignment: .bottom) { SlowStart(model: model) }
            case .signIn(let note): SignInView(model: model, note: note)
            case .problem(let problem): ProblemView(model: model, problem: problem)
            case .web: EmptyView()
            }
        }
        // Keeps the clock and battery readable: white on the Night colors, black on the rest.
        .preferredColorScheme(model.screen == .web && model.webIsDark ? .dark : .light)
        .onAppear {
            if cover == nil { cover = CoverWindow(model: model) }
            moved(to: phase)
        }
        .onChange(of: phase) { moved(to: $0) }
    }

    private func moved(to phase: ScenePhase) {
        switch phase {
        case .active: model.becameActive()
        case .background: model.wentToBackground()
        default: model.becameInactive()
        }
    }
}
