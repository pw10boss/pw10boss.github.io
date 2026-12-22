export function compressMemoImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error("画像を読み込めません"));
    reader.onload = () => {
      const image = new Image();
      image.onerror = () => reject(new Error("画像を読み込めません"));
      image.onload = () => {
        try {
          if (!image.width || !image.height) throw new Error("画像の大きさを確認できません");
          const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          const context = canvas.getContext("2d");
          if (!context) throw new Error("画像を処理できません");
          context.fillStyle = "#fff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          context.drawImage(image, 0, 0, canvas.width, canvas.height);
          for (const quality of [0.8, 0.65, 0.5, 0.35]) {
            const result = canvas.toDataURL("image/jpeg", quality);
            if (result.startsWith("data:image/jpeg;base64,") && result.length <= 700000) {
              resolve(result);
              return;
            }
          }
          throw new Error("画像を保存できる大きさに圧縮できません。別の画像を選んでください");
        } catch (error) {
          reject(error);
        }
      };
      image.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
