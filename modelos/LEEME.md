# Modelos del identificador «¿Qué planta o animal es?»

Se ejecutan dentro del móvil (ONNX Runtime Web, licencia MIT). Ni las fotos ni los audios salen del dispositivo.

| Archivo | Qué es | Origen | Licencia |
| --- | --- | --- | --- |
| `cantos.onnx` | BirdNET+ V3.0 Global 10K FP16 BNL, sin cambios | [birdnet-live-app](https://github.com/birdnet-team/birdnet-live-app), commit `c61c2ba` | Apache 2.0, con [uso aceptable](BIRDNET_ACCEPTABLE_USE.md) |
| `cantos_etiquetas.json` | Nombres, grupos y factores de BirdNET+ V3.0, reducidos | igual | Apache 2.0 |
| `plantas.onnx` | MobileNetV4-Hybrid-M PlantCLEF 2024; pesos guardados en 16 bits (modificado) | [PlantNet en Hugging Face](https://huggingface.co/PlantNet/mobilenetv4-hybrid-m-plantclef2024) | Apache 2.0 |
| `plantas_etiquetas.json` | Especies de ese modelo, con sinónimos pasados a iNaturalist | igual | Apache 2.0 |
| `vida.onnx` | Codificador de imagen de BioCLIP en int8 | [bioclip-vision-onnx](https://huggingface.co/TomHarteveld/bioclip-vision-onnx), a partir de [imageomics/bioclip](https://huggingface.co/imageomics/bioclip) | MIT |
| `especies_vectores.bin` | Un vector BioCLIP por especie (nombre + fotos de referencia de iNaturalist Open Data) de `datos/especies.json`, en el mismo orden | `scripts/especies_referencias.py` y `scripts/especies_vectores.py` | — |

`datos/especies.json` sale de iNaturalist y `datos/especies_epoca.json` del BirdNET+ Geomodel V4.0 (Apache 2.0).
Si se regenera `especies.json`, hay que regenerar también los vectores: van en el mismo orden.
