# -*- coding: utf-8 -*-
# Kolej Live - Pasażerski asystent kolejowy PWA (KM / SKM Warszawa)
# Copyright (C) 2026 Kolej Live Contributors
#
# This program is free software; you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation; either version 2 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program; if not, write to the Free Software
# Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301, USA.
#
# SPDX-License-Identifier: GPL-2.0-or-later

import unicodedata
from typing import List, Set

def normalize_station_name(text: str) -> str:
    """Normalizes station name: lowercase, removes Polish diacritics and excess whitespace."""
    if not text:
        return ""
    t = text.lower().replace('ł', 'l').replace('Ł', 'l').strip()
    return ''.join(c for c in unicodedata.normalize('NFD', t) if unicodedata.category(c) != 'Mn')

# Complete catalog of railway passenger stations served by SKM Warszawa & Koleje Mazowieckie (KM)
KM_SKM_STATIONS = [
    # --- Węzeł Warszawski & linie SKM ---
    "Warszawa Centralna", "Warszawa Śródmieście", "Warszawa Zachodnia", "Warszawa Wschodnia", 
    "Warszawa Gdańska", "Warszawa Włochy", "Warszawa Ochota", "Warszawa Powiśle", "Warszawa Stadion", 
    "Warszawa Toruńska", "Warszawa Praga", "Warszawa Żerań", "Warszawa Płudy", "Warszawa Choszczówka", 
    "Warszawa Zoo", "Warszawa Targówek", "Warszawa Wileńska", "Warszawa Rembertów", "Warszawa Wesoła", 
    "Warszawa Wola Grzybowska", "Warszawa Wawer", "Warszawa Anin", "Warszawa Międzylesie", "Warszawa Radość", 
    "Warszawa Miedzeszyn", "Warszawa Falenica", "Warszawa Michalin", "Warszawa Józefów", "Warszawa Świder", 
    "Warszawa Aleje Jerozolimskie", "Warszawa Rakowiec", "Warszawa Żwirki i Wigury", "Warszawa Służewiec", 
    "Warszawa Okęcie", "Warszawa Dawidy", "Warszawa Jeziorki", "Warszawa Powązki", "Warszawa Koło", 
    "Warszawa Młynów", "Warszawa Wola", "Warszawa Główna", "Warszawa Ursus", "Warszawa Ursus Niedźwiadek", 
    "Warszawa Gołąbki", "Warszawa Lotnisko Chopina", "Warszawa Zacisze-Wilno", "Warszawa Mokry Ług", "Warszawa Grochów",
    
    # --- Linia S1 & KM R1 (kierunek Pruszków / Grodzisk / Żyrardów / Skierniewice) ---
    "Piastów", "Pruszków", "Parzniew", "Brwinów", "Milanówek", "Grodzisk Mazowiecki", "Jaktorów", 
    "Międzyborów", "Żyrardów", "Sucha Żyrardowska", "Jesionka", "Radziwiłłów Mazowiecki", 
    "Skierniewice Rawka", "Skierniewice",

    # --- Linia S1 & KM R7 (kierunek Otwock / Celestynów / Pilawa / Dęblin) ---
    "Otwock", "Świdry Wielkie", "Pogorzel Warszawska", "Stara Wieś", "Celestynów", "Kołbiel", "Chrosna", 
    "Zabieżki", "Augustówka", "Pilawa", "Garwolin", "Ruda Talubska", "Wola Rowska", "Łaskarzew Majdan", 
    "Leokadia", "Sobolew", "Grabów Szlachecki", "Mika", "Życzyn", "Rokitnia Stara", "Dęblin",

    # --- Linia S2 & KM R2 / R21 (kierunek Sulejówek / Mińsk Maz. / Siedlce / Łuków / Czeremcha) ---
    "Sulejówek", "Sulejówek Miłosna", "Halinów", "Cisie", "Dębe Wielkie", "Nowy Konik", "Wrzosów", 
    "Mińsk Mazowiecki Anielina", "Mińsk Mazowiecki", "Barcząca", "Mrozy", "Grodziszcze Mazowieckie", 
    "Sosnowe", "Koszewnica", "Kotuń", "Sabinka", "Siedlce Zachodnie", "Siedlce", "Siedlce Wschodnie", 
    "Białki Siedleckie", "Kosiorki", "Borki Kosy", "Dziewule", "Radomyśl", "Krynka Łukowska", 
    "Łuków Zapowiednik", "Łuków", "Mordy", "Mordy Miasto", "Cierpigórz", "Niemojki", "Patków", 
    "Platerów", "Sarnaki", "Fronołów", "Siemiatycze", "Sycze", "Nurzec", "Nowosiółki", "Borowiki", "Czeremcha",

    # --- Linie S3, S4, KM R9 / R90 / RL (kierunek Legionowo / Modlin / Nasielsk / Ciechanów / Mława / Działdowo) ---
    "Michałów Reginów", "Legionowo", "Legionowo Piaski", "Wieliszew", "Zegrze Południowe", "Nieporęt", 
    "Dąbkowizna", "Radzymin", "Chotomów", "Janówek", "Nowy Dwór Mazowiecki", "Modlin", "Pomiechówek", 
    "Brody Warszawskie", "Studzianki Nowe", "Nasielsk", "Kątne", "Jackowo Dworskie", "Świercze", "Gąsocin", 
    "Kałęczyn", "Karniszyn", "Ciechanów Przemysłowy", "Ciechanów", "Czerwonka", "Konopki", "Stupsk Mazowiecki", 
    "Wyszyny", "Mława", "Mława Miasto", "Iłowo", "Narzym", "Działdowo",

    # --- Linie S4, S40, KM R8 / R80 / R81 / R82 (kierunek Piaseczno / Warka / Radom / Skarżysko / Drzewica) ---
    "Nowa Iwiczna", "Piaseczno", "Zalesie Górne", "Ustanówek", "Czachówek Górny", "Czachówek Południowy", 
    "Czachówek Wschodni", "Sułkowice", "Chynów", "Krężel", "Michalczew", "Grabów nad Pilicą", "Strzyżyna", 
    "Dobieszyn", "Warka", "Warka Miasto", "Boże", "Kruszyna", "Wola Bierwiecka", "Bartodzieje", "Lesiów", 
    "Radom Północny", "Radom Gołębiów", "Radom Główny", "Radom Południowy", "Rożki", "Ruda Wielka", 
    "Wola Lipieniecka", "Jastrząb", "Gąsawy Rządowe", "Szydłowiec", "Lipowe Pole", "Skarżysko-Kamienna", 
    "Góra Kalwaria", "Radom Krychnowice", "Kończyce Radomskie", "Wolanów", "Chronów Mniszek", "Wieniawa", 
    "Skrzynno", "Przysucha", "Smogorzów Przysuski", "Janiszewice", "Drzewica",

    # --- Linia KM R3 / R31 (kierunek Błonie / Sochaczew / Łowicz / Kutno / Płock / Sierpc) ---
    "Ożarów Mazowiecki", "Płochocin", "Błonie", "Błonie Rokitno", "Witanów", "Boża Wola", "Seroki", 
    "Teresin Niepokalanów", "Piasecznica", "Sochaczew", "Kornelin", "Leonów", "Kęszyce", "Jasionna Łowicka", 
    "Bednary", "Mysłaków", "Arkadia", "Łowicz Główny", "Łowicz Przedmieście", "Jackowice", "Zosinów", 
    "Żychlin", "Złotniki Kutnowskie", "Sklęczki", "Kutno", "Gostynin", "Łąck", "Płock", "Płock Radziwie", 
    "Płock Trzepowo", "Sierpc",

    # --- Linia KM R6 / R60 / R61 (kierunek Wołomin / Tłuszcz / Łochów / Małkinia / Ostrołęka / Czyżew / Chorzele) ---
    "Ząbki", "Zielonka", "Kobyłka Ossów", "Kobyłka", "Wołomin", "Wołomin Słoneczna", "Zagościniec", 
    "Dobczyn", "Klembów", "Jasienica Mazowiecka", "Tłuszcz", "Chrzęsne", "Mokra Wieś", "Barchów", 
    "Łochów", "Ostrówek Węgrowski", "Topór", "Sadowne Węgrowskie", "Prostyń", "Małkinia", "Zaręby Kościelne", 
    "Kietlanka", "Szulborze Wielkie", "Czyżew", "Grzebowce", "Pasieki", "Goworowo", "Gierwaty", "Ostrołęka", 
    "Grabowo", "Jastrząbka", "Parciaki", "Olszewka", "Raszujka", "Chorzele", "Mostówka", "Wyszków", 
    "Rybienko", "Somianka",

    # --- Linia KM R91 / R92 (kierunek Nasielsk – Sierpc) ---
    "Kownaty", "Cieksyn", "Wkra", "Dalanówek", "Płońsk", "Arcelin", "Baboszewo", "Kaczorowy", 
    "Raciąż", "Koziebrody", "Zawidz", "Zawidz Kościelny"
]

# Set of normalized names for fast lookup
NORMALIZED_KM_SKM_MAP = {normalize_station_name(s): s for s in KM_SKM_STATIONS}

def is_km_skm_station(station_name: str) -> bool:
    """Returns True if the station belongs to the SKM or KM network."""
    norm = normalize_station_name(station_name)
    
    # 1. Exact match
    if norm in NORMALIZED_KM_SKM_MAP:
        return True
        
    # 2. Check if station name starts with any known station (e.g. 'Warszawa Zachodnia peron 9')
    # or known station name starts with station name
    for k in NORMALIZED_KM_SKM_MAP:
        if norm.startswith(k) or (len(norm) >= 6 and k.startswith(norm)):
            return True
            
    # 3. All stations in Warsaw belong to the network
    if norm.startswith("warszawa"):
        return True
        
    return False

# Pre-normalized tuples (display_name, normalized_name) computed once at module load
PRE_NORMALIZED_KM_SKM = [(s, normalize_station_name(s)) for s in KM_SKM_STATIONS]

def find_candidate_stations(query: str, limit: int = 8) -> List[str]:
    """Finds matching KM/SKM stations by substring locally using pre-normalized cache."""
    norm_q = normalize_station_name(query)
    if len(norm_q) < 2:
        return []
        
    matches = []
    # Exact start matches first
    for s, norm_s in PRE_NORMALIZED_KM_SKM:
        if norm_s.startswith(norm_q):
            matches.append(s)
            
    # Substring matches second
    for s, norm_s in PRE_NORMALIZED_KM_SKM:
        if norm_q in norm_s and s not in matches:
            matches.append(s)
            
    return matches[:limit]
