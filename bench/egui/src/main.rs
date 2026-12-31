// The same scene as bench/scene.ts: build UI + layout + tessellate, no GPU submission.
use egui::*;
use std::time::Instant;

fn main() {
    let ctx = Context::default();
    let mut fonts = FontDefinitions::default();
    // The same font order as Beary (src/text/font.ts).
    let font = std::env::var("BEARY_FONT").ok().into_iter()
        .chain([r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf", "/System/Library/Fonts/Supplemental/Arial.ttf",
                "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"].map(String::from))
        .find_map(|p| std::fs::read(p).ok())
        .expect("No font found: set BEARY_FONT to a .ttf file");
    fonts.font_data.insert("d".into(), FontData::from_owned(font).into());
    fonts.families.get_mut(&FontFamily::Proportional).unwrap().insert(0, "d".into());
    ctx.set_fonts(fonts);
    ctx.style_mut(|s| s.spacing.item_spacing = vec2(8.0, 0.0));
    let input = || RawInput { screen_rect: Some(Rect::from_min_size(Pos2::ZERO, vec2(1280.0, 800.0))), ..Default::default() };
    let mut samples = Vec::new();
    let mut vertices = 0;
    let mut last = Vec::new();
    let mut scale = 1.0;
    for frame in 0..700 {
        let start = Instant::now();
        let out = ctx.run(input(), |ctx| {
            CentralPanel::default().show(ctx, |ui| {
                ui.horizontal(|ui| {
                    for i in 0..10 {
                        Frame::new().fill(Color32::from_rgb(88, 101, 242)).corner_radius(14).inner_margin(10)
                            .stroke(Stroke::new(1.0, Color32::from_white_alpha(48)))
                            .shadow(Shadow { offset: [0, 4], blur: 10, spread: 0, color: Color32::from_black_alpha(128) })
                            .show(ui, |ui| { ui.set_width(96.0); ui.set_height(70.0); ui.label(format!("Card {}", i + 1)); });
                    }
                });
                ui.add_space(10.0);
                ScrollArea::vertical().show_rows(ui, 24.0, 100_000, |ui, range| {
                    for i in range {
                        let bg = if i % 2 == 1 { Color32::from_rgb(43, 45, 49) } else { Color32::from_rgb(49, 51, 56) };
                        Frame::new().fill(bg).corner_radius(6).inner_margin(Margin::symmetric(8, 0)).show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.set_height(24.0);
                            ui.horizontal_centered(|ui| {
                                ui.add_sized([70.0, 18.0], Label::new(format!("#{i}")));
                                ui.label(format!("frame {} value {}", frame, i * 7));
                                ui.label("The quick brown fox jumps over the lazy dog. 0123456789");
                            });
                        });
                    }
                });
            });
        });
        let shapes = out.shapes.clone();
        let prims = ctx.tessellate(out.shapes, out.pixels_per_point);
        let ms = start.elapsed().as_secs_f64() * 1000.0;
        vertices = prims.iter().map(|p| match &p.primitive { epaint::Primitive::Mesh(m) => m.vertices.len(), _ => 0 }).sum();
        if frame >= 200 { samples.push(ms); }
        last = shapes;
        scale = out.pixels_per_point;
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("egui   median {:.2} ms  p99 {:.2} ms  vertices {}", samples[250], samples[495], vertices);
    let rss = memory_stats::memory_stats().map_or(0, |m| m.physical_mem) as f64 / 1e6;
    println!("RSS {rss:.0} MB\n\nWhere egui's vertices come from:");
    let mut kinds: std::collections::BTreeMap<&str, Vec<epaint::ClippedShape>> = Default::default();
    for s in last { sort(s.clip_rect, s.shape, &mut kinds); }
    for (kind, shapes) in kinds {
        let count = shapes.len();
        let n: usize = ctx.tessellate(shapes, scale).iter()
            .map(|p| match &p.primitive { epaint::Primitive::Mesh(m) => m.vertices.len(), _ => 0 }).sum();
        println!("  {kind:<24}{count:>4} shapes {n:>6} vertices");
    }
}

fn sort(clip_rect: Rect, shape: epaint::Shape, out: &mut std::collections::BTreeMap<&'static str, Vec<epaint::ClippedShape>>) {
    use epaint::Shape;
    let kind = match &shape {
        Shape::Vec(list) => { for s in list.clone() { sort(clip_rect, s, out); } return; }
        Shape::Noop => return,
        Shape::Text(_) => "text",
        Shape::Rect(r) if r.blur_width > 0.0 => "shadows",
        Shape::Rect(r) if r.stroke.width > 0.0 => "boxes with borders",
        Shape::Rect(_) => "boxes",
        _ => "other",
    };
    out.entry(kind).or_default().push(epaint::ClippedShape { clip_rect, shape });
}
