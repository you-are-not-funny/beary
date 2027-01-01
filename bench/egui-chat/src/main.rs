// The Beary chat demo (examples/chat.ts) in egui, for memory comparisons.
// Run: cargo run --release --manifest-path bench/egui-chat/Cargo.toml
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use eframe::egui::{self, Color32, RichText};

const CHANNELS: [&str; 5] = ["general", "announcements", "gpu-dev", "showcase", "random"];

struct Chat { server: usize, channel: usize, draft: String, messages: Vec<(usize, String)> }

fn panel(color: u32) -> egui::Frame {
    let c = Color32::from_rgb((color >> 16) as u8, (color >> 8) as u8, color as u8);
    egui::Frame::NONE.fill(c).inner_margin(12.0)
}

impl eframe::App for Chat {
    fn update(&mut self, ctx: &egui::Context, _: &mut eframe::Frame) {
        egui::SidePanel::left("servers").exact_width(72.0).resizable(false).frame(panel(0x1e1f22)).show(ctx, |ui| {
            for (i, name) in ["B", "G", "R", "JS"].iter().enumerate() {
                let fill = if i == self.server { Color32::from_rgb(88, 101, 242) } else { Color32::from_gray(50) };
                if ui.add(egui::Button::new(*name).fill(fill).corner_radius(24.0).min_size([48.0, 48.0].into())).clicked() { self.server = i; }
                ui.add_space(6.0);
            }
        });
        egui::SidePanel::left("channels").exact_width(240.0).resizable(false).frame(panel(0x2b2d31)).show(ctx, |ui| {
            for (i, name) in CHANNELS.iter().enumerate() {
                if ui.add_sized([216.0, 34.0], egui::Button::selectable(i == self.channel, format!("#  {name}"))).clicked() {
                    self.channel = i;
                    self.draft.clear();
                }
            }
        });
        egui::TopBottomPanel::top("header").frame(panel(0x313338)).show(ctx, |ui| {
            ui.heading(format!("#  {}", CHANNELS[self.channel]));
        });
        egui::TopBottomPanel::bottom("input").frame(panel(0x313338)).show(ctx, |ui| {
            ui.horizontal(|ui| {
                let width = ui.available_width() - 70.0;
                let hint = format!("Message #{}", CHANNELS[self.channel]);
                let input = ui.add_sized([width, 40.0], egui::TextEdit::singleline(&mut self.draft).hint_text(hint));
                let enter = input.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter));
                if (ui.add_sized([60.0, 40.0], egui::Button::new("Send")).clicked() || enter) && !self.draft.trim().is_empty() {
                    self.messages.push((self.channel, std::mem::take(&mut self.draft)));
                    input.request_focus();
                }
            });
        });
        egui::CentralPanel::default().frame(panel(0x313338)).show(ctx, |ui| {
            egui::ScrollArea::vertical().stick_to_bottom(true).auto_shrink(false).show(ui, |ui| {
                for (_, text) in self.messages.iter().filter(|m| m.0 == self.channel) {
                    ui.label(RichText::new("Beary").color(Color32::from_rgb(148, 156, 247)));
                    ui.label(text);
                    ui.add_space(10.0);
                }
            });
        });
    }
}

fn main() -> eframe::Result {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default().with_inner_size([1024.0, 640.0]),
        // Set EGUI_WGPU=1 to draw with wgpu instead of the default renderer.
        renderer: if std::env::var_os("EGUI_WGPU").is_some() { eframe::Renderer::Wgpu } else { eframe::Renderer::default() },
        ..Default::default()
    };
    eframe::run_native("egui chat", options, Box::new(|cc| {
        cc.egui_ctx.set_visuals(egui::Visuals::dark());
        // The same font as Beary on Windows.
        if let Ok(font) = std::fs::read(r"C:\Windows\Fonts\segoeui.ttf") {
            let mut fonts = egui::FontDefinitions::default();
            fonts.font_data.insert("segoe".into(), egui::FontData::from_owned(font).into());
            fonts.families.get_mut(&egui::FontFamily::Proportional).unwrap().insert(0, "segoe".into());
            cc.egui_ctx.set_fonts(fonts);
        }
        let messages = ["Welcome to Beary UI!", "Real TrueType text, anti-aliased boxes, scrolling and text editing, all on Bun + SDL3."];
        Ok(Box::new(Chat { server: 0, channel: 0, draft: String::new(), messages: messages.iter().map(|m| (0, m.to_string())).collect() }))
    }))
}
