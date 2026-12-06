// Список участников, их фотографии, персональная музыка и болотные титулы
export const PARTICIPANTS = [
  {
    id: "ivan_nevskiy",
    name: "Иван Невский",
    title: "🏋️‍♂️ Главный тренер этого болота",
    boom: "coach",
    photo: "./photos/ivan_nevskiy.jpg",
    photoPos: "center center",
    music: "./music/ivan_nevskiy.mp3"
  },
  {
    id: "vadim_mannaev",
    name: "Вадим Маннаев",
    title: "👑 Король этого болота",
    boom: "king",
    photo: "./photos/vadim_mannaev.jpg",
    photoPos: "center 28%",
    music: "./music/vadim_mannaev.mp3"
  },
  {
    id: "yana_khasanova",
    name: "Яна Хасанова",
    title: "🪙 Жила золотая болота",
    boom: "gold",
    photo: "./photos/yana_khasanova.jpg",
    photoPos: "center 28%",
    music: "./music/yana_khasanova.mp3"
  },
  {
    id: "marika_aznalina",
    name: "Марика Азналина",
    title: "✨ Ответственная по поддержанию вайба",
    boom: "vibe",
    photo: "./photos/marika_aznalina.jpg",
    photoPos: "center 78%",
    music: "./music/marika_aznalina.mp3"
  },
  {
    id: "aleksandr_solomko",
    name: "Александр Соломко",
    title: "🔥 Главный секс-символ болота",
    boom: "hot",
    photo: "./photos/aleksandr_solomko.jpg",
    photoPos: "center 26%",
    music: "./music/aleksandr_solomko.mp3"
  },
  {
    id: "anton_andreev",
    name: "Антон Андреев",
    title: "🍖 Ответственный по шашлыку на болоте",
    boom: "bbq",
    photo: "./photos/anton_andreev.jpg",
    photoPos: "center 28%",
    music: "./music/anton_andreev.mp3"
  },
  {
    id: "anastasiya_chikunova",
    name: "Анастасия Чикунова",
    title: "🩺 Айболит болота",
    boom: "medic",
    photo: "./photos/anastasiya_chikunova.jpg",
    photoPos: "center 18%",
    music: "./music/anastasiya_chikunova.mp3"
  },
  {
    id: "veronika_melnikova",
    name: "Вероника Мельникова",
    title: "👑 Королева болота",
    boom: "queen",
    photo: "./photos/veronika_melnikova.jpg",
    photoPos: "center 36%",
    music: "./music/veronika_melnikova.mp3"
  }
];

// Парочки, которые не должны выпадать друг другу
export const FORBIDDEN_PAIRS = [
  ["anton_andreev", "yana_khasanova"],
  ["vadim_mannaev", "veronika_melnikova"],
  ["aleksandr_solomko", "marika_aznalina"],
  ["ivan_nevskiy", "anastasiya_chikunova"]
];
