# n0lavar’s Interactive Map

Night City in 2045 for your Cyberpunk RED games /// **[Open Interactive Map](https://n0lavar.github.io/interactive_map_night_city_2045/)**

[![Map Visits](https://github.com/n0lavar/interactive_map_night_city_2045/raw/refs/heads/badges/master/map-visits.svg)](https://n0lavar.github.io/interactive_map_night_city_2045/)
[![Map Markers](https://github.com/n0lavar/interactive_map_night_city_2045/raw/refs/heads/badges/master/map-markers.svg)](https://n0lavar.github.io/interactive_map_night_city_2045/)
[![Location References](https://github.com/n0lavar/interactive_map_night_city_2045/raw/refs/heads/badges/master/location-references.svg)](https://n0lavar.github.io/interactive_map_night_city_2045/)
[![Transit Lines](https://github.com/n0lavar/interactive_map_night_city_2045/raw/refs/heads/badges/master/transit-lines.svg)](https://n0lavar.github.io/interactive_map_night_city_2045/)
[![Transit Stops](https://github.com/n0lavar/interactive_map_night_city_2045/raw/refs/heads/badges/master/transit-stops.svg)](https://n0lavar.github.io/interactive_map_night_city_2045/)
[![Source code license: GPLv3](https://github.com/n0lavar/interactive_map_night_city_2045/raw/refs/heads/badges/master/license.svg)](https://n0lavar.github.io/interactive_map_night_city_2045/)

[![Patreon](https://img.shields.io/badge/Patreon-F96854?logo=patreon&logoColor=white)](https://www.patreon.com/cw/n0lavar/membership)
[![BuyMeACoffee](https://raw.githubusercontent.com/pachadotdev/buymeacoffee-badges/main/bmc-donate-yellow.svg)](https://buymeacoffee.com/n0lavar)
[![Boosty](https://img.shields.io/badge/Boosty-F15F2C?logo=boosty&logoColor=white)](https://boosty.to/n0lavar)

**Welcome to Night City, choom!**

Where’s the nearest clinic after a firefight? Where can the crew rent a bed for the night?
This interactive map of Night City in 2045 helps Cyberpunk RED players and Game Masters find the places
they need during play, plan a way around dangerous districts, and work out how long the trip will take.

## Features

### Search

Search by location name, description, publication code, or street name.

### Filters

- **Location type.** Find medical facilities, shops, transport stops, corporate offices, and more.
  Choose whether locations must match any or all selected tags.
- **Source.** Show locations from selected books or DLCs, such as *Night City Atlas* or *Cargo Containers & Cube Hotels*.

### Map layers

Toggle district boundaries, street names, and transit lines, or show only transport stops.

### Plan your route

Choose your starting point and destination by name, code, or a click on the map. Compare walking, driving,
public transit, taxi, and flight options. The GPS shows estimated travel times, stops, transfers, and fares
where applicable. If the crew has access to the Executive Monorail, enable it to include those routes.

### Game Master tools

Turn on **Show GM information** to see security details for districts and individual locations where available.
Check who provides security and how patrol intensity changes between day and night.

## Using the Map at Your Table

- **Get patched up.** Select *Clinics* and *Hospitals* with *Any tag*. Check the markers near the crew
  and compare travel times to see which facility they can reach first.
- **Find a bed for the night.** Filter by *Cube hotels* and open nearby markers to see what each place offers.
- **Avoid a dangerous district.** Turn on district boundaries and check where the GPS route crosses them.
  If it cuts through hostile territory, pick a point outside the district and plan the detour in two legs.
- **Make a deadline.** Set the crew’s starting point and destination in the GPS. Compare the cab ride,
  including pickup time, with the trip by NCART.
- **Look up a location mid-session.** Search for Camden Court and open its marker.

## Accuracy & Limitations

- **Sources.** Each location entry lists its publication and code. When two books describe the same place,
  the map keeps their accounts separate. If details differ, the GM decides which apply to the campaign.
- **Map positions.** A marker gives you a point to navigate to. For an encounter, the GM decides where
  entrances, checkpoints, and other features sit within the site.
- **Routes.** The GPS uses the connections recorded on the map. A missing connection can prevent it from
  finding a route even when the GM would allow a shortcut.
- **Time and cost.** The map estimates travel time by scaling per-district travel times to the distance
  covered in each district. Taxi fares depend on the service and can vary with the districts crossed.
  The GM can adjust these estimates for traffic, roadblocks, or a chase.

## License

The original source code of this project is licensed under GNU GPLv3.

### Third-party intellectual property

This tool is not intended to replace the Cyberpunk RED Core Rulebook.

Cyberpunk, Cyberpunk RED, Night City, and related names, terminology, game data, and other intellectual property belong
to R. Talsorian Games and/or their respective licensors. Such material is not licensed under GNU GPLv3 by this
repository.

n0lavar’s Interactive Map is unofficial content provided under the Homebrew Content Policy of R. Talsorian Games and is not approved
or endorsed by RTG. This content references materials that are the property of R. Talsorian Games and its licensees.

### Third-party software notices

- OpenLayers (BSD-2-Clause)
- RBush (MIT)
- Quickselect (ISC)

The production build includes the full license texts and copyright notices in
`dist/THIRD-PARTY-LICENSES.txt`.
