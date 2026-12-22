import CoreImage
import UIKit

/// Reading QR codes in pictures, on the device.
enum QRCode {
    /// The text of the QR codes in a picture; links to set up codes first.
    static func texts(in image: UIImage) -> [String] {
        guard let picture = CIImage(image: image),
              let detector = CIDetector(ofType: CIDetectorTypeQRCode, context: nil,
                                        options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]) else { return [] }
        let texts = detector.features(in: picture).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
        return texts.filter(Otp.isSetupLink) + texts.filter { !Otp.isSetupLink($0) }
    }
}
