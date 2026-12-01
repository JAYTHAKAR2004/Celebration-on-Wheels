import type { CameraPreset, CarType } from '../../../types/booking';

export type Vec3 = [number, number, number];

export interface VehicleAttachments {
  frontGrille: Vec3;
  bonnetFront: Vec3;
  bonnetCenter: Vec3;
  bonnetLeft: Vec3;
  bonnetRight: Vec3;
  mirrorLeft: Vec3;
  mirrorRight: Vec3;
  roofFront: Vec3;
  roofCenter: Vec3;
  roofRear: Vec3;
  trunkCenter: Vec3;
  rearBoard: Vec3;
  doorFrontLeft: Vec3;
  doorFrontRight: Vec3;
  doorRearLeft: Vec3;
  doorRearRight: Vec3;
}

export const VEHICLE_ATTACHMENTS: Record<CarType, VehicleAttachments> = {
  sedan: {
    frontGrille: [0, 0.45, 2.26],
    bonnetFront: [0, 0.72, 1.98],
    bonnetCenter: [0, 0.81, 1.38],
    bonnetLeft: [-0.46, 0.78, 1.48],
    bonnetRight: [0.46, 0.78, 1.48],
    mirrorLeft: [-0.98, 0.92, 0.56],
    mirrorRight: [0.98, 0.92, 0.56],
    roofFront: [0, 1.36, 0.28],
    roofCenter: [0, 1.38, -0.18],
    roofRear: [0, 1.34, -0.68],
    trunkCenter: [0, 0.89, -1.78],
    rearBoard: [0, 0.64, -2.26],
    doorFrontLeft: [-0.92, 0.75, 0.22],
    doorFrontRight: [0.92, 0.75, 0.22],
    doorRearLeft: [-0.92, 0.75, -0.68],
    doorRearRight: [0.92, 0.75, -0.68],
  },
  suv: {
    frontGrille: [0, 0.58, 2.28],
    bonnetFront: [0, 0.98, 2.02],
    bonnetCenter: [0, 1.05, 1.45],
    bonnetLeft: [-0.52, 1.02, 1.54],
    bonnetRight: [0.52, 1.02, 1.54],
    mirrorLeft: [-1.06, 1.15, 0.66],
    mirrorRight: [1.06, 1.15, 0.66],
    roofFront: [0, 1.69, 0.35],
    roofCenter: [0, 1.71, -0.35],
    roofRear: [0, 1.69, -1.12],
    trunkCenter: [0, 1.08, -2.14],
    rearBoard: [0, 0.76, -2.28],
    doorFrontLeft: [-0.99, 0.94, 0.25],
    doorFrontRight: [0.99, 0.94, 0.25],
    doorRearLeft: [-0.99, 0.94, -0.75],
    doorRearRight: [0.99, 0.94, -0.75],
  },
};

export const CAMERA_PRESETS: Record<
  CameraPreset,
  { label: string; position: Vec3; target: Vec3 }
> = {
  hero: {
    label: '3/4 Studio',
    position: [4.2, 1.9, 4.4],
    target: [0, 0.75, 0],
  },
  front: {
    label: 'Front',
    position: [0.15, 1.35, 5.1],
    target: [0, 0.75, 0.35],
  },
  side: {
    label: 'Side',
    position: [5.4, 1.35, 0.05],
    target: [0, 0.78, 0],
  },
  rear: {
    label: 'Rear',
    position: [-0.2, 1.45, -5.1],
    target: [0, 0.78, -0.25],
  },
};

export const EXTERNAL_GLB_MODELS: Record<
  CarType,
  { enabled: boolean; url: string }
> = {
  sedan: { enabled: false, url: '/models/sedan.glb' },
  suv: { enabled: false, url: '/models/suv.glb' },
};

