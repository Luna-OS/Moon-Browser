import AVFoundation
import SwiftUI
import UIKit

/// Scans one QR code with the camera. The picture stays on the device.
@MainActor
struct QRScannerSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var problem: String?

    let prompt: String
    /// Called once, right before the sheet closes.
    let onFound: (String) -> Void

    var body: some View {
        NavigationStack {
            Group {
                if let problem {
                    PagesEmptyState(systemImage: "camera", title: "No camera", message: problem)
                } else {
                    scanner
                }
            }
            .pagesNavigation(title: "Scan QR Code")
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { dismiss() }
                }
            }
        }
        .tint(Color.lumaAccent)
    }

    private var scanner: some View {
        QRScannerView(onFound: { text in
            onFound(text)
            dismiss()
        }, onProblem: { problem = $0 })
        .ignoresSafeArea(edges: .bottom)
        .overlay {
            RoundedRectangle(cornerRadius: 24, style: .continuous)
                .stroke(Color.white.opacity(0.85), lineWidth: 3)
                .frame(width: 240, height: 240)
                .accessibilityHidden(true)
        }
        .overlay(alignment: .bottom) {
            Text(prompt)
                .font(.callout)
                .multilineTextAlignment(.center)
                .foregroundStyle(Color.white)
                .padding(14)
                .background(Color.black.opacity(0.6), in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                .padding(20)
        }
    }
}

private struct QRScannerView: UIViewControllerRepresentable {
    let onFound: (String) -> Void
    let onProblem: (String) -> Void

    func makeUIViewController(context: Context) -> QRScannerController {
        let controller = QRScannerController()
        controller.onFound = onFound
        controller.onProblem = onProblem
        return controller
    }

    func updateUIViewController(_ controller: QRScannerController, context: Context) {}
}

@MainActor
private final class QRScannerController: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    var onFound: ((String) -> Void)?
    var onProblem: ((String) -> Void)?

    private let session = AVCaptureSession()
    /// Starting and stopping the camera takes a while: not on the main thread.
    private let queue = DispatchQueue(label: "io.lunaos.luma.camera")
    private var preview: AVCaptureVideoPreviewLayer?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        Task { await start() }
    }

    private func start() async {
        guard let camera = AVCaptureDevice.default(for: .video) else {
            onProblem?("This device has no camera Luma can use. Choose a picture of the code instead.")
            return
        }
        guard await AVCaptureDevice.requestAccess(for: .video) else {
            onProblem?("Luma may not use the camera. You can allow it in Settings → Apps → Luma → Camera, or choose a picture of the code instead.")
            return
        }
        let output = AVCaptureMetadataOutput()
        guard let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input), session.canAddOutput(output) else {
            onProblem?("The camera couldn't be started.")
            return
        }
        session.addInput(input)
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        guard output.availableMetadataObjectTypes.contains(.qr) else {
            onProblem?("The camera can't read QR codes.")
            return
        }
        output.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        view.layer.addSublayer(layer)
        preview = layer
        layoutPreview()
        let session = session
        queue.async { session.startRunning() }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        layoutPreview()
    }

    private func layoutPreview() {
        guard let preview else { return }
        preview.frame = view.bounds
        let angle: CGFloat
        switch view.window?.windowScene?.interfaceOrientation ?? .portrait {
        case .landscapeRight: angle = 0
        case .landscapeLeft: angle = 180
        case .portraitUpsideDown: angle = 270
        default: angle = 90
        }
        if let connection = preview.connection, connection.isVideoRotationAngleSupported(angle) {
            connection.videoRotationAngle = angle
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        stop()
    }

    private func stop() {
        let session = session
        queue.async {
            if session.isRunning { session.stopRunning() }
        }
    }

    nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject],
                                    from connection: AVCaptureConnection) {
        guard let text = objects.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first else { return }
        // The delegate's queue is the main one.
        MainActor.assumeIsolated {
            guard let found = onFound else { return }
            onFound = nil
            stop()
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            found(text)
        }
    }
}
