import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let channel = FlutterMethodChannel(
      name: "splitledger/receipt", binaryMessenger: engineBridge.applicationRegistrar.messenger())
    channel.setMethodCallHandler { call, reply in
      guard call.method == "read", let bytes = call.arguments as? FlutterStandardTypedData else {
        reply(FlutterMethodNotImplemented)
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        let rows = (try? ReceiptReader.lines(bytes.data)) ?? []
        DispatchQueue.main.async { reply(rows) }
      }
    }
  }
}

import Vision
import ImageIO

enum ReceiptReader {
  static func lines(_ data: Data) throws -> [String] {
    guard let source = CGImageSourceCreateWithData(data as CFData, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 3000
          ] as CFDictionary) else { return [] }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    request.minimumTextHeight = 0.006
    do {
      try VNImageRequestHandler(cgImage: image).perform([request])
    } catch {
      request.recognitionLevel = .fast
      try VNImageRequestHandler(cgImage: image).perform([request])
    }
    // Vision often returns each table column as a separate observation; crumpled/tilted
    // receipts also shift left and right columns vertically. Compare against the row's
    // running center Y and avoid merging horizontally overlapping observations.
    let words = (request.results ?? []).sorted { $0.boundingBox.midY > $1.boundingBox.midY }
    var rows = [[VNRecognizedTextObservation]]()
    for word in words {
      let box = word.boundingBox
      var placed = false
      if let lastIndex = rows.indices.last {
        let row = rows[lastIndex]
        let avgMidY = row.reduce(0.0) { $0 + $1.boundingBox.midY } / CGFloat(row.count)
        let refH = max(row.reduce(0.0) { max($0, $1.boundingBox.height) }, box.height)
        let overlapsX = row.contains { obs in
          let o = obs.boundingBox
          return min(o.maxX, box.maxX) - max(o.minX, box.minX) > min(o.width, box.width) * 0.35
        }
        if !overlapsX && abs(avgMidY - box.midY) < refH * 0.78 {
          rows[lastIndex].append(word)
          placed = true
        }
      }
      if !placed {
        rows.append([word])
      }
    }
    return rows.map { row in
      row.sorted { $0.boundingBox.minX < $1.boundingBox.minX }
        .compactMap { $0.topCandidates(1).first?.string }.joined(separator: " ")
    }
  }
}
