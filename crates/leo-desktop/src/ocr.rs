pub fn reader() -> Option<leo_web::captions::Ocr> {
    #[cfg(any(target_os = "macos", windows))]
    {
        Some(std::sync::Arc::new(read))
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        None
    }
}

#[cfg(target_os = "macos")]
fn read(bytes: &[u8]) -> anyhow::Result<String> {
    use anyhow::Context;
    use objc2::rc::{Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{msg_send, sel};
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSError, NSString};

    #[link(name = "Vision", kind = "framework")]
    unsafe extern "C" {}

    objc2::rc::autoreleasepool(|_| unsafe {
        let asking = AnyClass::get(c"VNRecognizeTextRequest").context("no text recognition")?;
        let handing = AnyClass::get(c"VNImageRequestHandler").context("no text recognition")?;
        let request: Retained<AnyObject> = msg_send![asking, new];
        let _: () = msg_send![&request, setRecognitionLevel: 0isize];
        let _: () = msg_send![&request, setUsesLanguageCorrection: Bool::YES];
        let detects: Bool =
            msg_send![&request, respondsToSelector: sel!(setAutomaticallyDetectsLanguage:)];
        if detects.as_bool() {
            let _: () = msg_send![&request, setAutomaticallyDetectsLanguage: Bool::YES];
        }
        let data = NSData::with_bytes(bytes);
        let options = NSDictionary::<NSString, AnyObject>::new();
        let handler: Allocated<AnyObject> = msg_send![handing, alloc];
        let handler: Retained<AnyObject> =
            msg_send![handler, initWithData: &*data, options: &*options];
        let requests = NSArray::from_retained_slice(std::slice::from_ref(&request));
        let done: Result<(), Retained<NSError>> =
            msg_send![&handler, performRequests: &*requests, error: _];
        done.map_err(|e| anyhow::anyhow!("{}", e.localizedDescription()))?;
        let results: Option<Retained<NSArray<AnyObject>>> = msg_send![&request, results];
        let mut lines = Vec::new();
        for seen in results.iter().flat_map(|r| r.iter()) {
            let best: Retained<NSArray<AnyObject>> = msg_send![&seen, topCandidates: 1usize];
            if let Some(best) = best.firstObject() {
                let text: Retained<NSString> = msg_send![&best, string];
                lines.push(text.to_string());
            }
        }
        Ok(lines.join("\n"))
    })
}

#[cfg(windows)]
fn read(bytes: &[u8]) -> anyhow::Result<String> {
    use windows::Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, BitmapTransform, ColorManagementMode,
        ExifOrientationMode,
    };
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::{DataWriter, InMemoryRandomAccessStream};

    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(bytes)?;
    writer.StoreAsync()?.join()?;
    writer.DetachStream()?;
    stream.Seek(0)?;
    let decoder = BitmapDecoder::CreateAsync(&stream)?.join()?;
    let (width, height) = (decoder.PixelWidth()?, decoder.PixelHeight()?);
    let most = OcrEngine::MaxImageDimension()?;
    let scale = f64::from(most) / f64::from(width.max(height).max(1));
    let transform = BitmapTransform::new()?;
    if scale < 1.0 {
        transform.SetScaledWidth(((f64::from(width) * scale) as u32).max(1))?;
        transform.SetScaledHeight(((f64::from(height) * scale) as u32).max(1))?;
    }
    let bitmap = decoder
        .GetSoftwareBitmapTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Premultiplied,
            &transform,
            ExifOrientationMode::RespectExifOrientation,
            ColorManagementMode::DoNotColorManage,
        )?
        .join()?;
    let engine = OcrEngine::TryCreateFromUserProfileLanguages()?;
    let found = engine.RecognizeAsync(&bitmap)?.join()?;
    let mut lines = Vec::new();
    for line in found.Lines()? {
        lines.push(line.Text()?.to_string());
    }
    Ok(lines.join("\n"))
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    #[ignore = "runs the real macOS text recognition: cargo test -p leo-desktop ocr -- --ignored"]
    fn vision_reads_the_words_in_a_picture() {
        let dir = tempfile::tempdir().unwrap();
        let text = "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='120'><rect width='600' height='120' fill='white'/><text x='20' y='75' font-size='48' font-family='Helvetica'>Bellman Ford relaxes</text></svg>";
        let svg = dir.path().join("words.svg");
        std::fs::write(&svg, text).unwrap();
        let converted = leo_core::children::quiet_command("/usr/bin/qlmanage")
            .args(["-t", "-s", "600", "-o"])
            .arg(dir.path())
            .arg(&svg)
            .output()
            .unwrap();
        assert!(converted.status.success());
        let bytes = std::fs::read(dir.path().join("words.svg.png")).unwrap();
        let read = super::read(&bytes).unwrap();
        assert!(read.contains("Bellman"), "{read:?}");
    }
}
