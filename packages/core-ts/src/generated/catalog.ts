// Generated from schema/catalog.json by `pnpm --filter @coffee-db/core-ts generate`.
// Do not edit: change catalog.json and generate again.
export const catalog = {
  "schemaVersion": 4,
  "enums": {
    "form": [
      {
        "value": "wholeBean",
        "label": "Whole bean"
      },
      {
        "value": "ground",
        "label": "Ground"
      }
    ],
    "roastLevel": [
      {
        "value": "light",
        "label": "Light"
      },
      {
        "value": "mediumLight",
        "label": "Medium-light"
      },
      {
        "value": "medium",
        "label": "Medium"
      },
      {
        "value": "mediumDark",
        "label": "Medium-dark"
      },
      {
        "value": "dark",
        "label": "Dark"
      }
    ],
    "process": [
      {
        "value": "washed",
        "label": "Washed"
      },
      {
        "value": "natural",
        "label": "Natural"
      },
      {
        "value": "honey",
        "label": "Honey"
      },
      {
        "value": "anaerobic",
        "label": "Anaerobic"
      },
      {
        "value": "carbonicMaceration",
        "label": "Carbonic maceration"
      },
      {
        "value": "wetHulled",
        "label": "Wet-hulled"
      },
      {
        "value": "experimental",
        "label": "Experimental"
      },
      {
        "value": "other",
        "label": "Other"
      }
    ],
    "species": [
      {
        "value": "arabica",
        "label": "100% Arabica"
      },
      {
        "value": "robusta",
        "label": "100% Robusta"
      },
      {
        "value": "arabicaRobusta",
        "label": "Arabica / Robusta"
      },
      {
        "value": "other",
        "label": "Other"
      }
    ],
    "composition": [
      {
        "value": "singleOrigin",
        "label": "Single origin"
      },
      {
        "value": "blend",
        "label": "Blend"
      }
    ],
    "bestFor": [
      {
        "value": "espresso",
        "label": "Espresso"
      },
      {
        "value": "milk",
        "label": "Milk drinks"
      },
      {
        "value": "filter",
        "label": "Filter"
      },
      {
        "value": "frenchPress",
        "label": "French press"
      },
      {
        "value": "aeroPress",
        "label": "AeroPress"
      },
      {
        "value": "moka",
        "label": "Moka pot"
      },
      {
        "value": "coldBrew",
        "label": "Cold brew"
      },
      {
        "value": "omni",
        "label": "Omni"
      }
    ],
    "certification": [
      {
        "value": "organic",
        "label": "Organic"
      },
      {
        "value": "fairTrade",
        "label": "Fairtrade"
      },
      {
        "value": "rainforestAlliance",
        "label": "Rainforest Alliance"
      },
      {
        "value": "birdFriendly",
        "label": "Bird Friendly"
      },
      {
        "value": "demeter",
        "label": "Demeter (biodynamic)"
      }
    ],
    "decafMethod": [
      {
        "value": "swissWater",
        "label": "Swiss Water"
      },
      {
        "value": "sugarcane",
        "label": "Sugarcane (EA)"
      },
      {
        "value": "co2",
        "label": "CO2"
      },
      {
        "value": "mountainWater",
        "label": "Mountain Water"
      },
      {
        "value": "methyleneChloride",
        "label": "Methylene chloride"
      },
      {
        "value": "other",
        "label": "Other"
      }
    ],
    "continent": [
      {
        "value": "africa",
        "label": "Africa"
      },
      {
        "value": "centralAmerica",
        "label": "Central America"
      },
      {
        "value": "southAmerica",
        "label": "South America"
      },
      {
        "value": "asia",
        "label": "Asia"
      },
      {
        "value": "oceania",
        "label": "Oceania"
      }
    ]
  },
  "countries": [
    {
      "code": "BI",
      "name": "Burundi",
      "continent": "africa"
    },
    {
      "code": "CM",
      "name": "Cameroon",
      "continent": "africa"
    },
    {
      "code": "CD",
      "name": "DR Congo",
      "continent": "africa"
    },
    {
      "code": "ET",
      "name": "Ethiopia",
      "continent": "africa"
    },
    {
      "code": "KE",
      "name": "Kenya",
      "continent": "africa"
    },
    {
      "code": "MW",
      "name": "Malawi",
      "continent": "africa"
    },
    {
      "code": "RW",
      "name": "Rwanda",
      "continent": "africa"
    },
    {
      "code": "TZ",
      "name": "Tanzania",
      "continent": "africa"
    },
    {
      "code": "UG",
      "name": "Uganda",
      "continent": "africa"
    },
    {
      "code": "ZM",
      "name": "Zambia",
      "continent": "africa"
    },
    {
      "code": "ZW",
      "name": "Zimbabwe",
      "continent": "africa"
    },
    {
      "code": "CI",
      "name": "Ivory Coast",
      "continent": "africa"
    },
    {
      "code": "MG",
      "name": "Madagascar",
      "continent": "africa"
    },
    {
      "code": "CR",
      "name": "Costa Rica",
      "continent": "centralAmerica"
    },
    {
      "code": "SV",
      "name": "El Salvador",
      "continent": "centralAmerica"
    },
    {
      "code": "GT",
      "name": "Guatemala",
      "continent": "centralAmerica"
    },
    {
      "code": "HN",
      "name": "Honduras",
      "continent": "centralAmerica"
    },
    {
      "code": "MX",
      "name": "Mexico",
      "continent": "centralAmerica"
    },
    {
      "code": "NI",
      "name": "Nicaragua",
      "continent": "centralAmerica"
    },
    {
      "code": "PA",
      "name": "Panama",
      "continent": "centralAmerica"
    },
    {
      "code": "CU",
      "name": "Cuba",
      "continent": "centralAmerica"
    },
    {
      "code": "DO",
      "name": "Dominican Republic",
      "continent": "centralAmerica"
    },
    {
      "code": "HT",
      "name": "Haiti",
      "continent": "centralAmerica"
    },
    {
      "code": "JM",
      "name": "Jamaica",
      "continent": "centralAmerica"
    },
    {
      "code": "PR",
      "name": "Puerto Rico",
      "continent": "centralAmerica"
    },
    {
      "code": "BO",
      "name": "Bolivia",
      "continent": "southAmerica"
    },
    {
      "code": "BR",
      "name": "Brazil",
      "continent": "southAmerica"
    },
    {
      "code": "CO",
      "name": "Colombia",
      "continent": "southAmerica"
    },
    {
      "code": "EC",
      "name": "Ecuador",
      "continent": "southAmerica"
    },
    {
      "code": "PE",
      "name": "Peru",
      "continent": "southAmerica"
    },
    {
      "code": "VE",
      "name": "Venezuela",
      "continent": "southAmerica"
    },
    {
      "code": "CN",
      "name": "China",
      "continent": "asia"
    },
    {
      "code": "IN",
      "name": "India",
      "continent": "asia"
    },
    {
      "code": "ID",
      "name": "Indonesia",
      "continent": "asia"
    },
    {
      "code": "LA",
      "name": "Laos",
      "continent": "asia"
    },
    {
      "code": "MM",
      "name": "Myanmar",
      "continent": "asia"
    },
    {
      "code": "NP",
      "name": "Nepal",
      "continent": "asia"
    },
    {
      "code": "PH",
      "name": "Philippines",
      "continent": "asia"
    },
    {
      "code": "TH",
      "name": "Thailand",
      "continent": "asia"
    },
    {
      "code": "TL",
      "name": "Timor-Leste",
      "continent": "asia"
    },
    {
      "code": "VN",
      "name": "Vietnam",
      "continent": "asia"
    },
    {
      "code": "YE",
      "name": "Yemen",
      "continent": "asia"
    },
    {
      "code": "TW",
      "name": "Taiwan",
      "continent": "asia"
    },
    {
      "code": "PG",
      "name": "Papua New Guinea",
      "continent": "oceania"
    },
    {
      "code": "AU",
      "name": "Australia",
      "continent": "oceania"
    },
    {
      "code": "US",
      "name": "United States (Hawaii)",
      "continent": "oceania"
    }
  ],
  "varieties": [
    "74110",
    "74112",
    "Arara",
    "Batian",
    "Bourbon",
    "Castillo",
    "Catimor",
    "Catuai",
    "Caturra",
    "Colombia",
    "Gesha",
    "Heirloom",
    "Icatu",
    "Java",
    "Laurina",
    "Maragogype",
    "Marsellesa",
    "Mundo Novo",
    "Obata",
    "Pacamara",
    "Pacas",
    "Parainema",
    "Pink Bourbon",
    "Red Bourbon",
    "Ruiru 11",
    "S795",
    "SL28",
    "SL34",
    "Sarchimor",
    "Sidra",
    "Tabi",
    "Typica",
    "Villa Sarchi",
    "Wush Wush",
    "Yellow Bourbon"
  ],
  "flavorWheel": [
    {
      "value": "fruity",
      "label": "Fruity",
      "color": "#D9534F",
      "descriptors": [
        "Berry",
        "Blackberry",
        "Raspberry",
        "Blueberry",
        "Strawberry",
        "Red fruits",
        "Cherry",
        "Blackcurrant",
        "Citrus",
        "Lemon",
        "Orange",
        "Grapefruit",
        "Lime",
        "Apple",
        "Pear",
        "Peach",
        "Apricot",
        "Plum",
        "Grape",
        "Pineapple",
        "Mango",
        "Passion fruit",
        "Tropical fruit",
        "Coconut",
        "Pomegranate",
        "Bergamot",
        "Raisin",
        "Prune",
        "Dried fig",
        "Date"
      ]
    },
    {
      "value": "floral",
      "label": "Floral",
      "color": "#C77DBA",
      "descriptors": [
        "Jasmine",
        "Rose",
        "Chamomile",
        "Orange blossom",
        "Lavender",
        "Hibiscus",
        "Black tea",
        "Earl grey"
      ]
    },
    {
      "value": "sweet",
      "label": "Sweet",
      "color": "#E0A030",
      "descriptors": [
        "Caramel",
        "Brown sugar",
        "Cane sugar",
        "Panela",
        "Honey",
        "Maple syrup",
        "Molasses",
        "Caramelized",
        "Vanilla",
        "Toffee",
        "Butterscotch",
        "Candy"
      ]
    },
    {
      "value": "nuttyCocoa",
      "label": "Nutty / Cocoa",
      "color": "#8D5B3E",
      "descriptors": [
        "Chocolate",
        "Dark chocolate",
        "Milk chocolate",
        "Cocoa",
        "Hazelnut",
        "Almond",
        "Peanut",
        "Walnut",
        "Praline",
        "Nougat"
      ]
    },
    {
      "value": "spices",
      "label": "Spices",
      "color": "#B5652A",
      "descriptors": [
        "Cinnamon",
        "Clove",
        "Nutmeg",
        "Cardamom",
        "Anise",
        "Black pepper",
        "Ginger",
        "Pungent"
      ]
    },
    {
      "value": "roasted",
      "label": "Roasted",
      "color": "#5A4636",
      "descriptors": [
        "Toasted",
        "Malt",
        "Cereal",
        "Grain",
        "Brown roast",
        "Smoky",
        "Tobacco",
        "Pipe tobacco",
        "Burnt",
        "Biscuit",
        "Bread"
      ]
    },
    {
      "value": "sourFermented",
      "label": "Sour / Fermented",
      "color": "#9C6FB5",
      "descriptors": [
        "Winey",
        "Whiskey",
        "Rum",
        "Fermented",
        "Overripe",
        "Kombucha",
        "Yogurt",
        "Acetic",
        "Sour",
        "Citric acid",
        "Malic acid",
        "Alcohol"
      ]
    },
    {
      "value": "greenVegetative",
      "label": "Green / Vegetative",
      "color": "#5E9B5A",
      "descriptors": [
        "Herbal",
        "Grassy",
        "Green tea",
        "Pea",
        "Peapod",
        "Beany",
        "Under-ripe",
        "Hay-like",
        "Olive oil",
        "Fresh",
        "Mint"
      ]
    },
    {
      "value": "other",
      "label": "Other",
      "color": "#7A8A99",
      "descriptors": [
        "Earthy",
        "Woody",
        "Cedar",
        "Leather",
        "Mineral",
        "Salty",
        "Papery",
        "Musty"
      ]
    }
  ],
  "states": {
    "coffeeStatus": [
      "pending",
      "approved",
      "rejected",
      "merged",
      "deleted"
    ],
    "roasterStatus": [
      "pending",
      "approved",
      "merged"
    ],
    "createdVia": [
      "web",
      "app",
      "import",
      "admin"
    ],
    "photoSide": [
      "front",
      "back"
    ],
    "reportReason": [
      "spam",
      "offensive",
      "wrongData",
      "duplicate",
      "copyright",
      "other"
    ],
    "reportStatus": [
      "open",
      "resolved"
    ],
    "suggestionStatus": [
      "open",
      "applied",
      "rejected"
    ]
  },
  "limits": {
    "name": 120,
    "edition": 80,
    "description": 300,
    "url": 500,
    "importer": 120,
    "region": 120,
    "producer": 120,
    "washingStation": 120,
    "harvest": 20,
    "processDetail": 200,
    "roasterName": 120,
    "reportText": 500,
    "listItem": 60,
    "origins": 10,
    "packages": 10,
    "varieties": 10,
    "bestFor": 8,
    "roasterNotes": 30,
    "certifications": 10,
    "possibleDuplicates": 50,
    "altitudeMax": 9000,
    "weightGMax": 100000,
    "photoBytes": 122880,
    "pendingPerUser": 30,
    "submissionsPerDay": 20,
    "suggestionsPerDay": 20
  }
} as const;
