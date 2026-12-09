// 安全释放 Three.js 对象树中的几何体与材质（不释放共享贴图）
export function disposeObject(root) {
  if (!root) return;
  const disposeOne = (obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (Array.isArray(obj.material)) obj.material.forEach((m) => m?.dispose());
      else obj.material.dispose();
    }
  };
  if (typeof root.traverse === 'function') root.traverse(disposeOne);
  else disposeOne(root);
}
