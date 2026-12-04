// On-device OCR helper for TripLink.
//
// Uses Apple's Vision framework, which ships with macOS, so the demo does not
// need Tesseract, an API key, or a network connection. The Python service
// compiles this file once and calls it with a document path.
//
// Output is JSON on stdout:
//   {"engine":"macos_vision","pages":1,"text":"...","lines":[{"text":"...","confidence":0.98}]}
//
// Errors go to stderr and produce a non-zero exit code.

import AppKit
import Foundation
import PDFKit
import Vision

struct OcrLine: Codable {
    let text: String
    let confidence: Double
}

struct OcrResult: Codable {
    let engine: String
    let pages: Int
    let text: String
    let lines: [OcrLine]
}

func recognise(cgImage: CGImage) throws -> [OcrLine] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["en-US"]
    request.minimumTextHeight = 0.005

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    try handler.perform([request])

    return (request.results ?? []).compactMap { observation in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        return OcrLine(
            text: candidate.string,
            confidence: Double(candidate.confidence)
        )
    }
}

func recognise(image: NSImage) throws -> [OcrLine] {
    guard let cgImage = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
        return []
    }
    return try recognise(cgImage: cgImage)
}

func recognise(pdfAt url: URL) throws -> (lines: [OcrLine], pages: Int) {
    guard let document = PDFDocument(url: url) else {
        throw NSError(domain: "TripLinkOCR", code: 2, userInfo: [
            NSLocalizedDescriptionKey: "Cannot open PDF"
        ])
    }

    var lines: [OcrLine] = []
    let pageLimit = min(document.pageCount, 3)
    for index in 0..<pageLimit {
        guard let page = document.page(at: index) else { continue }
        let bounds = page.bounds(for: .mediaBox)
        // Render at 2x so small print survives OCR.
        let image = page.thumbnail(
            of: NSSize(width: bounds.width * 2, height: bounds.height * 2),
            for: .mediaBox
        )
        lines.append(contentsOf: try recognise(image: image))
    }
    return (lines, pageLimit)
}

let arguments = CommandLine.arguments
guard arguments.count >= 2 else {
    FileHandle.standardError.write("usage: vision_ocr <document-path>\n".data(using: .utf8)!)
    exit(64)
}

let path = arguments[1]
let url = URL(fileURLWithPath: path)

do {
    let lines: [OcrLine]
    let pages: Int
    if url.pathExtension.lowercased() == "pdf" {
        let result = try recognise(pdfAt: url)
        lines = result.lines
        pages = result.pages
    } else {
        guard let image = NSImage(contentsOf: url) else {
            throw NSError(domain: "TripLinkOCR", code: 3, userInfo: [
                NSLocalizedDescriptionKey: "Cannot open image"
            ])
        }
        lines = try recognise(image: image)
        pages = 1
    }

    let result = OcrResult(
        engine: "macos_vision",
        pages: pages,
        text: lines.map(\.text).joined(separator: "\n"),
        lines: lines
    )
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys]
    let data = try encoder.encode(result)
    FileHandle.standardOutput.write(data)
} catch {
    FileHandle.standardError.write(
        "ocr failed: \(error.localizedDescription)\n".data(using: .utf8)!
    )
    exit(1)
}
