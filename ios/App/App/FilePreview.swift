import QuickLook

/// Shows a downloaded file with iOS's own viewer, which can also share and save it. The copy goes when the viewer closes.
final class FilePreview: NSObject, QLPreviewControllerDataSource, QLPreviewControllerDelegate {
    private var file: URL?

    func show(_ file: URL, from controller: UIViewController) {
        guard controller.presentedViewController == nil else { // tapped twice
            remove(file)
            return
        }
        self.file = file
        let viewer = QLPreviewController()
        viewer.dataSource = self
        viewer.delegate = self
        controller.present(viewer, animated: true)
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
