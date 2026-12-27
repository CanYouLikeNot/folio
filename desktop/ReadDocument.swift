// Private, single-use reader. The parent passes bytes on stdin, never a file path or URL.
import Foundation
import PDFKit
import Vision
import ImageIO
import CoreImage

let data = FileHandle.standardInput.readDataToEndOfFile()
guard !data.isEmpty && data.count <= 52_428_800 else { exit(2) }

struct Result: Encodable {
    var text = ""
    var pages = 1
    var visited = 0
    var recognised = 0
    var empty = 0
    var truncated = false
    var remaining: Int { max(0, 1_000_000 - text.utf8.count) }
    mutating func append(_ part: String, at page: Int? = nil) {
        visited += 1
        let content = part.trimmingCharacters(in: .whitespacesAndNewlines)
        if content.isEmpty { empty += 1; return }
        let header = page.map { "[Page \($0)]\n" } ?? ""
        let chunk = (text.isEmpty ? "" : "\n\n") + header + content
        if chunk.utf8.count > remaining {
            text += String(decoding: chunk.utf8.prefix(remaining), as: UTF8.self)
            truncated = true
        } else {
            text += chunk
        }
    }
}

func readImage(_ image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.automaticallyDetectsLanguage = true
    try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
    return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
}

func thumbnail(_ data: Data, maximum: Int = 3200) -> CGImage? {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let kind = CGImageSourceGetType(source) as String?,
          ["public.png", "public.jpeg", "public.heic", "public.heif", "public.tiff", "org.webmproject.webp"].contains(kind),
          let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString:Any],
          let width = info[kCGImagePropertyPixelWidth] as? Int,
          let height = info[kCGImagePropertyPixelHeight] as? Int,
          (1...65535).contains(width), (1...65535).contains(height), width * height <= 150_000_000
    else { return nil }

    // ImageIO can omit the EXIF rotation on PNG thumbnails. Apply it explicitly
    // after downsampling, before writing a fresh image without source metadata.
    let options = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: false,
        kCGImageSourceThumbnailMaxPixelSize: maximum,
    ] as CFDictionary
    guard let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else { return nil }
    let orientation = info[kCGImagePropertyOrientation] as? Int32 ?? 1
    if orientation == 1 { return thumb }
    guard (2...8).contains(orientation) else { return nil }
    let oriented = CIImage(cgImage:thumb).oriented(forExifOrientation:orientation)
    return CIContext().createCGImage(oriented, from:oriented.extent)
}

var result = Result()
switch CommandLine.arguments.dropFirst().first {
case "pdf":
    guard let doc = PDFDocument(data: data) else { exit(3) }
    guard !doc.isLocked && doc.allowsCopying else { exit(4) }
    result.pages = doc.pageCount
    for index in 0..<min(doc.pageCount, 500) {
        if result.truncated || result.remaining == 0 { break }
        autoreleasepool {
            guard let page = doc.page(at: index) else { result.append(""); return }
            var content = page.string?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            if content.isEmpty && result.recognised < 12 {
                let box = page.bounds(for: .cropBox)
                if box.width.isFinite && box.height.isFinite && box.width >= 1 && box.height >= 1 {
                    // A bounded thumbnail keeps scanned pages out of the main app's memory.
                    let factor = min(1_100 / box.width, 1_100 / box.height)
                    let thumb = page.thumbnail(of: NSSize(width: box.width * factor, height: box.height * factor), for: .cropBox)
                    if let image = thumb.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                        result.recognised += 1
                        content = (try? readImage(image)) ?? ""
                    }
                }
            }
            result.append(content, at: index + 1)
        }
    }
    if result.visited < result.pages { result.truncated = true }
case "qr":
    guard data.count < 256,
          let code = CIFilter(name: "CIQRCodeGenerator", parameters: ["inputMessage":data, "inputCorrectionLevel":"M"])?.outputImage,
          let png = CIContext().pngRepresentation(of: code.transformed(by: CGAffineTransform(scaleX: 8, y: 8)), format: .RGBA8, colorSpace: CGColorSpaceCreateDeviceRGB())
    else { exit(5) }
    FileHandle.standardOutput.write(png)
    exit(0)
case "photo", "preview":
    // Decode pixels and apply orientation, without copying original EXIF or location tags.
    let limit = CommandLine.arguments[1] == "preview" ? 1440 : 3200
    guard let image = thumbnail(data, maximum: limit) else { exit(5) }
    let bytes = NSMutableData()
    guard let sink = CGImageDestinationCreateWithData(bytes, "public.jpeg" as CFString, 1, nil) else { exit(5) }
    CGImageDestinationAddImage(sink, image, [kCGImageDestinationLossyCompressionQuality: 0.9] as CFDictionary)
    guard CGImageDestinationFinalize(sink) else { exit(5) }
    FileHandle.standardOutput.write(bytes as Data)
    exit(0)
case "image":
    guard let image = thumbnail(data), let content = try? readImage(image) else { exit(5) }
    result.recognised = 1
    result.append(content)
default:
    exit(2)
}
guard let output = try? JSONEncoder().encode(result) else { exit(6) }
FileHandle.standardOutput.write(output)
