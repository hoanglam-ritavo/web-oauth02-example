import type { Profile } from "../src/auth/profile.js";

// Independent provider contract fixture; each call owns its nested data.
export function profileFields(): Pick<Profile, "active" | "learning_group_id" | "avatar"> & {
  position: NonNullable<Profile["position"]>;
} {
  return {
    active: true,
    learning_group_id: 42,
    avatar: "https://example.invalid/avatar.png",
    position: {
      text: "Công ty Rita / Phòng Kỹ thuật",
      ids_path: "001/0042",
      parser: {
        group: "", company: "Công ty Rita", department: "Phòng Kỹ thuật",
        board: "", region: "", store: "", warehouse: "", factory: "",
        workshop: "", showroom: "", center: "", cafe: "", others: ["Đội A"],
      },
    },
  };
}
