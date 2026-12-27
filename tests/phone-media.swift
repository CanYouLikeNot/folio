import CoreGraphics
import Foundation
import ImageIO

let dir = FileManager.default.temporaryDirectory.appendingPathComponent(
  "folio-photo-" + UUID().uuidString)
try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
defer { try? FileManager.default.removeItem(at: dir) }
let ctx = CGContext(
  data: nil, width: 4010, height: 2880, bitsPerComponent: 8, bytesPerRow: 0,
  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
ctx.setFillColor(CGColor(red: 0.3, green: 0.7, blue: 0.5, alpha: 1.0))
ctx.fill(CGRect(x: 0, y: 0, width: 4010, height: 2880))
let photo = ctx.makeImage()!
let decoder = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? "build/folio-read")
for (kind, ext) in [
  ("public.heic", "heic"), ("public.jpeg", "jpg"), ("public.png", "png"), ("public.tiff", "tiff"),
] {
  let dest = dir.appendingPathComponent("test." + ext)
  let sink = CGImageDestinationCreateWithURL(dest as CFURL, kind as CFString, 1, nil)!
  let meta: [CFString: Any] = [
    kCGImagePropertyOrientation: 6,
    kCGImagePropertyGPSDictionary: [
      kCGImagePropertyGPSLatitude: 1.23, kCGImagePropertyGPSLongitude: 2.34,
      kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitudeRef: "W",
    ], kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFArtist: "Synthetic source"],
  ]
  CGImageDestinationAddImage(sink, photo, meta as CFDictionary)
  precondition(CGImageDestinationFinalize(sink))
  let original = CGImageSourceCreateWithURL(dest as CFURL, nil)!
  let input = CGImageSourceCopyPropertiesAtIndex(original, 0, nil)! as NSDictionary
  if ext == "heic" || ext == "jpg" { precondition(input[kCGImagePropertyGPSDictionary] != nil) }
  for mode in ["photo", "preview"] {
    let run = Process()
    run.executableURL = decoder
    run.arguments = [mode]
    run.standardInput = try FileHandle(forReadingFrom: dest)
    let channel = Pipe()
    run.standardOutput = channel
    try run.run()
    let output = channel.fileHandleForReading.readDataToEndOfFile()
    run.waitUntilExit()
    precondition(run.terminationStatus == 0)
    let source = CGImageSourceCreateWithData(output as CFData, nil)!
    let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil)! as NSDictionary
    let w = props[kCGImagePropertyPixelWidth] as! Int
    let h = props[kCGImagePropertyPixelHeight] as! Int
    precondition(max(w, h) == (mode == "photo" ? 3200 : 1440))
    if (input[kCGImagePropertyOrientation] as? Int) == 6 { precondition(h > w) }
    precondition(
      props[kCGImagePropertyGPSDictionary] == nil && !props.description.contains("Synthetic source")
    )
    print(kind, mode, w, h, "passed")
  }
}
