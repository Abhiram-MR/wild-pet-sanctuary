import * as THREE from 'three';

// Stand-in for @dgreenheck/ez-tree's texture module (see vite.config.ts): its Phong materials are discarded, so
// every lookup returns one shared empty texture instead of decoding the library's inlined images.
const empty = new THREE.Texture();
export const getBarkTexture = () => empty;
export const getLeafTexture = () => empty;
