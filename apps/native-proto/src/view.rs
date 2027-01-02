use eframe::egui;
use glam::{Mat4, Vec3};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    D3,
    Top,
    Side,
}

#[derive(Clone, Copy, Debug)]
pub struct Camera3d {
    pub yaw: f32,
    pub pitch: f32,
    pub dist: f32,
    pub target: Vec3,
}

#[derive(Clone, Copy, Debug)]
pub struct OrthoCamera {
    pub height: f32,
    pub x: f32,
    pub y: f32,
}

#[derive(Clone, Copy, Debug)]
pub struct ViewState {
    pub mode: Mode,
    pub camera: Camera3d,
    pub top: OrthoCamera,
    pub side: OrthoCamera,
}

impl Default for ViewState {
    fn default() -> Self {
        Self {
            mode: Mode::D3,
            camera: Camera3d {
                yaw: 0.6,
                pitch: 0.55,
                dist: 1.0,
                target: Vec3::ZERO,
            },
            top: OrthoCamera {
                height: 1.0,
                x: 0.0,
                y: 0.0,
            },
            side: OrthoCamera {
                height: 1.0,
                x: 0.0,
                y: 0.0,
            },
        }
    }
}

impl ViewState {
    pub fn projection(&self, aspect: f32) -> Mat4 {
        let aspect = aspect.max(0.01);
        match self.mode {
            Mode::D3 => {
                let c = self.camera;
                let dir = Vec3::new(
                    c.yaw.cos() * c.pitch.cos(),
                    c.pitch.sin(),
                    c.yaw.sin() * c.pitch.cos(),
                );
                let eye = c.target + dir * c.dist;
                Mat4::perspective_rh(45f32.to_radians(), aspect, c.dist / 2000.0, c.dist * 40.0)
                    * Mat4::look_at_rh(eye, c.target, Vec3::Y)
            }
            Mode::Top => {
                let c = self.top;
                Mat4::orthographic_rh(
                    -c.height * aspect,
                    c.height * aspect,
                    -c.height,
                    c.height,
                    -50000.0,
                    50000.0,
                ) * Mat4::look_at_rh(
                    Vec3::new(c.x, 10000.0, c.y),
                    Vec3::new(c.x, 0.0, c.y),
                    Vec3::NEG_Z,
                )
            }
            Mode::Side => {
                let c = self.side;
                Mat4::orthographic_rh(
                    -c.height,
                    c.height,
                    -c.height / aspect,
                    c.height / aspect,
                    -50000.0,
                    50000.0,
                ) * Mat4::look_at_rh(
                    Vec3::new(c.x, c.y, 5000.0),
                    Vec3::new(c.x, c.y, 0.0),
                    Vec3::Y,
                )
            }
        }
    }

    pub fn fit(&mut self, min: Vec3, max: Vec3, side_min: Vec3, side_max: Vec3) {
        let center = (min + max) * 0.5;
        let radius = ((max - min).length() * 0.5).max(1.0);
        self.camera = Camera3d {
            yaw: 0.6,
            pitch: 0.55,
            dist: radius * 2.5,
            target: center,
        };
        let width = (max.x - min.x).max(max.z - min.z).max(1.0);
        self.top = OrthoCamera {
            height: width * 0.55,
            x: center.x,
            y: center.z,
        };
        self.side = OrthoCamera {
            height: ((side_max.x - side_min.x) * 0.52).max(1.0),
            x: (side_min.x + side_max.x) * 0.5,
            y: (side_min.y + side_max.y) * 0.5,
        };
    }

    pub fn apply_pointer(&mut self, ui: &egui::Ui, response: &egui::Response, rect: egui::Rect) {
        let delta = response.drag_delta();
        let scroll = ui.input(|input| input.smooth_scroll_delta.y);
        if self.mode == Mode::D3 {
            let c = &mut self.camera;
            if response.dragged_by(egui::PointerButton::Primary) {
                c.yaw += delta.x * 0.006;
                c.pitch = (c.pitch + delta.y * 0.006).clamp(0.02, 1.55);
            }
            if response.dragged_by(egui::PointerButton::Secondary)
                || response.dragged_by(egui::PointerButton::Middle)
            {
                let right = Vec3::new(-c.yaw.sin(), 0.0, c.yaw.cos());
                let forward = Vec3::new(-c.yaw.cos(), 0.0, -c.yaw.sin());
                let scale = c.dist / rect.height().max(1.0) * 1.2;
                c.target += right * (-delta.x * scale) + forward * (delta.y * scale);
            }
            if response.hovered() && scroll != 0.0 {
                let factor = (1.0 - scroll * 0.0015).clamp(0.5, 1.5);
                c.dist = (c.dist * factor).clamp(5.0, 200000.0);
            }
        } else if self.mode == Mode::Top {
            let c = &mut self.top;
            let scale = c.height * 2.0 / rect.height().max(1.0);
            if response.dragged() {
                c.x -= delta.x * scale;
                c.y -= delta.y * scale;
            }
            if response.hovered() && scroll != 0.0 {
                c.height = (c.height * (1.0 - scroll * 0.0015)).clamp(5.0, 100000.0);
            }
        } else {
            let c = &mut self.side;
            let scale = c.height * 2.0 / rect.width().max(1.0);
            if response.dragged() {
                c.x -= delta.x * scale;
                c.y += delta.y * scale;
            }
            if response.hovered() && scroll != 0.0 {
                c.height = (c.height * (1.0 - scroll * 0.0015)).clamp(5.0, 100000.0);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_sets_positive_camera_scales() {
        let mut view = ViewState::default();
        view.fit(
            Vec3::ZERO,
            Vec3::new(100.0, 30.0, 50.0),
            Vec3::ZERO,
            Vec3::new(100.0, 80.0, 0.0),
        );
        assert!(view.camera.dist > 0.0);
        assert!(view.top.height > 0.0);
        assert!(view.side.height > 0.0);
    }

    #[test]
    fn projection_remains_finite_for_small_aspect() {
        let view = ViewState::default();
        let matrix = view.projection(0.0);
        assert!(matrix.to_cols_array().iter().all(|value| value.is_finite()));
    }
}
