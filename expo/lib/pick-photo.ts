import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface PickedPhoto {
  uri: string;
  contentType: string;
  /** Width over height. */
  aspect: number;
}

/** Whether this build of the app can open the photo library. A phone build made before photos were added cannot. */
export const canPickPhoto = Platform.OS === "web" || Boolean(requireOptionalNativeModule("ExponentImagePicker"));

/** Opens the phone's photo library for one photo; undefined when the person backs out. */
export async function pickPhoto(): Promise<PickedPhoto | undefined> {
  if (!canPickPhoto) return undefined;
  const ImagePicker = require("expo-image-picker") as typeof import("expo-image-picker");
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return undefined;
  return { uri: asset.uri, contentType: asset.mimeType ?? "image/jpeg", aspect: asset.width && asset.height ? asset.width / asset.height : 0.8 };
}
