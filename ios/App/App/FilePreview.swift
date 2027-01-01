import QuickLook

/// Shows a downloaded file with iOS's own viewer, which can also share and save it. The copy goes when the viewer closes.
final class FilePreview: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private var file: URL?
    private weak var viewer: QLPreviewController?

    func show(_ file: URL, from controller: UIViewController) {
        guard controller.presentedViewController == nil else { // tapped twice
            remove(file)
            return
        }
        self.file = file
        let viewer = QLPreviewController()
        viewer.dataSource = self
        viewer.delegate = self
        self.viewer = viewer
        controller.present(viewer, animated: true)
    }

    /// Closes it at once, with whatever it opened itself, such as the share sheet.
    func close() {
        viewer?.presentingViewController?.dismiss(animated: false)
        if let file { remove(file) }
        file = nil
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { file == nil ? 0 : 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        (file ?? URL(fileURLWithPath: "/")) as NSURL
    }

    func previewControllerDidDismiss(_ controller: QLPreviewController) {
        if let file { remove(file) }
        file = nil
    }

    private func remove(_ file: URL) {
        try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
}
