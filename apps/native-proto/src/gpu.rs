//! GPU 그리기 — 화면 밖 그림(색 + 깊이, MSAA 4배)에 3D 를 그리고, egui 가 그 그림을 보기 창에 붙임
//! 덩어리마다 꼭짓점·번호 버퍼 한 번만 올림 (매 프레임 다시 올리지 않음)
use crate::scene::{Mesh, V};
use eframe::egui_wgpu::wgpu;
use wgpu::util::DeviceExt;

pub struct Gpu {
    pub vb: wgpu::Buffer,
    pub ib: wgpu::Buffer,
    pub n: u32,
}
pub fn upload(dev: &wgpu::Device, m: &Mesh, name: &str) -> Option<Gpu> {
    if m.i.is_empty() {
        return None;
    }
    Some(Gpu {
        vb: dev.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(name),
            contents: bytemuck::cast_slice(&m.v),
            usage: wgpu::BufferUsages::VERTEX,
        }),
        ib: dev.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some(name),
            contents: bytemuck::cast_slice(&m.i),
            usage: wgpu::BufferUsages::INDEX,
        }),
        n: m.i.len() as u32,
    })
}

pub const FMT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;
const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
const MSAA: u32 = 4;

pub struct Renderer {
    solid: wgpu::RenderPipeline,
    alpha: wgpu::RenderPipeline,
    ub: wgpu::Buffer,
    bg: wgpu::BindGroup,
    pub size: [u32; 2],
    msaa: Option<wgpu::TextureView>,
    depth: Option<wgpu::TextureView>,
    pub color: Option<wgpu::Texture>,
    pub view: Option<wgpu::TextureView>,
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct U {
    vp: [[f32; 4]; 4],
    light: [f32; 4],
}

pub struct DrawParams<'a> {
    pub vp: glam::Mat4,
    pub light: glam::Vec3,
    pub ground_alpha: f32,
    pub background: [f64; 3],
    pub solid: &'a [&'a Gpu],
    pub alpha: &'a [&'a Gpu],
}

impl Renderer {
    pub fn new(dev: &wgpu::Device) -> Self {
        let sm = dev.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("tunnel"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shader.wgsl").into()),
        });
        let ub = dev.create_buffer(&wgpu::BufferDescriptor {
            label: Some("u"),
            size: std::mem::size_of::<U>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bgl = dev.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: None,
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });
        let bg = dev.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &bgl,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: ub.as_entire_binding(),
            }],
        });
        let pl = dev.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[Some(&bgl)],
            ..Default::default()
        });
        let attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x4];
        let mk = |fs: &str, blend: Option<wgpu::BlendState>, zw: bool| {
            dev.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(fs),
                layout: Some(&pl),
                vertex: wgpu::VertexState {
                    module: &sm,
                    entry_point: Some("vs"),
                    compilation_options: Default::default(),
                    buffers: &[Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<V>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &attrs,
                    })],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &sm,
                    entry_point: Some(fs),
                    compilation_options: Default::default(),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: FMT,
                        blend,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                }),
                primitive: wgpu::PrimitiveState {
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: DEPTH,
                    depth_write_enabled: Some(zw),
                    depth_compare: Some(wgpu::CompareFunction::LessEqual),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: wgpu::MultisampleState {
                    count: MSAA,
                    ..Default::default()
                },
                multiview_mask: None,
                cache: None,
            })
        };
        Self {
            solid: mk("fs", None, true),
            alpha: mk("fs_alpha", Some(wgpu::BlendState::ALPHA_BLENDING), false),
            ub,
            bg,
            size: [0, 0],
            msaa: None,
            depth: None,
            color: None,
            view: None,
        }
    }
    /// 보기 창 크기가 바뀌면 그림판을 다시 만듦 → true
    pub fn resize(&mut self, dev: &wgpu::Device, w: u32, h: u32) -> bool {
        let (w, h) = (w.max(1), h.max(1));
        if self.size == [w, h] && self.color.is_some() {
            return false;
        }
        let tex = |fmt, samples, usage| {
            dev.create_texture(&wgpu::TextureDescriptor {
                label: None,
                size: wgpu::Extent3d {
                    width: w,
                    height: h,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: samples,
                dimension: wgpu::TextureDimension::D2,
                format: fmt,
                usage,
                view_formats: &[],
            })
        };
        self.msaa = Some(
            tex(FMT, MSAA, wgpu::TextureUsages::RENDER_ATTACHMENT).create_view(&Default::default()),
        );
        self.depth = Some(
            tex(DEPTH, MSAA, wgpu::TextureUsages::RENDER_ATTACHMENT)
                .create_view(&Default::default()),
        );
        let c = tex(
            FMT,
            1,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );
        self.view = Some(c.create_view(&Default::default()));
        self.color = Some(c);
        self.size = [w, h];
        true
    }
    pub fn draw(&self, dev: &wgpu::Device, q: &wgpu::Queue, params: DrawParams<'_>) {
        q.write_buffer(
            &self.ub,
            0,
            bytemuck::bytes_of(&U {
                vp: params.vp.to_cols_array_2d(),
                light: [
                    params.light.x,
                    params.light.y,
                    params.light.z,
                    params.ground_alpha,
                ],
            }),
        );
        let mut enc = dev.create_command_encoder(&Default::default());
        {
            let mut rp = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("3d"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: self.msaa.as_ref().unwrap(),
                    resolve_target: self.view.as_ref(),
                    depth_slice: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: params.background[0],
                            g: params.background[1],
                            b: params.background[2],
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Discard,
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: self.depth.as_ref().unwrap(),
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Discard,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            rp.set_bind_group(0, &self.bg, &[]);
            rp.set_pipeline(&self.solid);
            for g in params.solid {
                rp.set_vertex_buffer(0, g.vb.slice(..));
                rp.set_index_buffer(g.ib.slice(..), wgpu::IndexFormat::Uint32);
                rp.draw_indexed(0..g.n, 0, 0..1);
            }
            rp.set_pipeline(&self.alpha);
            for g in params.alpha {
                rp.set_vertex_buffer(0, g.vb.slice(..));
                rp.set_index_buffer(g.ib.slice(..), wgpu::IndexFormat::Uint32);
                rp.draw_indexed(0..g.n, 0, 0..1);
            }
        }
        q.submit([enc.finish()]);
    }
}
