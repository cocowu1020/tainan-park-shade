(() => {
  const toggle = document.getElementById("toggle-3d");
  const container = document.getElementById("map-3d");
  const flatContainer = map.getContainer();
  const buildings = document.getElementById("show-buildings");
  const rasterTiles = street._url;
  const imageryTiles = imagery._url;
  const layerSpecs = [
    ["gaps", "districtGapsLayer", "fill"],
    ["villages", "villagesLayer", "fill"],
    ["parks", "parksLayer", "fill"],
    ["shadows", "currentShadowLayer", "fill", "#434c70", 0.48],
    ["tree-shadows", "currentTreeShadowLayer", "fill", "#277653", 0.46],
    ["trees", "treesLayer", "fill", "#4e8253", 0.68],
    ["buildings", "buildingsLayer", "fill-extrusion"],
    ["indoor", "indoorPlacesLayer", "circle"],
    ["outdoor", "outdoorPlacesLayer", "circle"],
  ];
  const displayed = new Map();
  const empty = { type: "FeatureCollection", features: [] };
  let renderer;
  let library;
  let active = false;
  let hasOpened = false;
  let pendingFrame;

  function styleLayer([id, , type, color, opacity]) {
    const leafColor = ["coalesce", ["get", "mapColor"], "#738075"];
    const leafOpacity = ["coalesce", ["get", "mapOpacity"], 0.72];
    const paints = {
      fill: { "fill-color": color ?? leafColor, "fill-opacity": opacity ?? leafOpacity },
      circle: { "circle-color": leafColor, "circle-opacity": leafOpacity, "circle-radius": 4,
        "circle-stroke-width": 1, "circle-stroke-color": "#fff" },
      "fill-extrusion": {
        "fill-extrusion-height": ["max", 0, ["to-number", ["get", "height_m"], 0]],
        "fill-extrusion-color": ["interpolate", ["linear"],
          ["to-number", ["get", "height_m"], 0], 0, "#eac092", 22, "#d99259", 55, "#b87049"],
        "fill-extrusion-vertical-gradient": true,
      },
    };
    return { id, source: id, type, paint: paints[type] };
  }

  function featureData(group, styled) {
    const features = [];
    group.eachLayer((layer) => {
      const feature = layer.toGeoJSON(false);
      if (styled) {
        feature.properties = { ...feature.properties,
          mapColor: layer.options.fillColor ?? layer.options.color,
          mapOpacity: layer.options.fillOpacity };
      }
      features.push(feature);
    });
    return { type: "FeatureCollection", features };
  }

  function refresh() {
    if (!active || !renderer?.getSource("parks") || pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = null;
      if (!active) return;
      renderer.setLayoutProperty("imagery", "visibility", map.hasLayer(imagery) ? "visible" : "none");
      renderer.setLayoutProperty("streets", "visibility", map.hasLayer(imagery) ? "none" : "visible");
      for (const [id, key, type, color] of layerSpecs) {
        const group = state[key];
        const visible = group && map.hasLayer(group);
        renderer.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
        if (!visible) continue;
        const previous = displayed.get(id);
        const metric = id === "parks" ? state.metric : null;
        if (previous?.group !== group || previous?.metric !== metric) {
          renderer.getSource(id).setData(featureData(group, type !== "fill-extrusion" && !color));
          displayed.set(id, { group, metric });
        }
      }
    });
  }

  function loadLibrary() {
    library ??= new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://unpkg.com/maplibre-gl@5.6.2/dist/maplibre-gl.js";
      script.onload = resolve;
      script.onerror = () => {
        library = null;
        script.remove();
        reject(new Error("The 3D map library could not be loaded."));
      };
      document.head.append(script);
    });
    return library;
  }

  function createRenderer() {
    const sources = Object.fromEntries(layerSpecs.map(([id]) => [id, { type: "geojson", data: empty }]));
    const raster = (url, attribution) => ({ type: "raster", tiles: [url], tileSize: 256, maxzoom: 19, attribution });
    const view = new maplibregl.Map({
      container, center: [120.22, 23], zoom: 11, pitch: 48, bearing: -15, minZoom: 8, maxZoom: 19,
      style: { version: 8,
        sources: { ...sources, streets: raster(rasterTiles, "Tiles © Esri; data providers listed by Esri"),
          imagery: raster(imageryTiles, "Imagery © Esri and contributors") },
        layers: [
          { id: "ground", type: "background", paint: { "background-color": "#f4f1e7" } },
          { id: "streets", source: "streets", type: "raster", paint: { "raster-saturation": -0.65, "raster-opacity": 0.72 } },
          { id: "imagery", source: "imagery", type: "raster", layout: { visibility: "none" } },
          ...layerSpecs.map(styleLayer),
        ],
        light: { anchor: "viewport", position: [1.5, 220, 55], intensity: 0.35 },
      },
    });
    view.addControl(new maplibregl.NavigationControl(), "top-right");
    view.on("load", refresh);
    view.on("click", (event) => {
      const feature = view.queryRenderedFeatures(event.point, { layers: layerSpecs.map(([id]) => id) })[0];
      if (!feature) return;
      const props = feature.properties;
      const popups = {
        parks: () => parkPopup(props),
        buildings: () => `Building height: ${number(props.height_m)} m`,
        trees: () => `Tree canopy ≥${number(props.canopy_min, 0)} m`,
        gaps: () => gapPopup(props, document.getElementById("gap-layer").value),
        indoor: () => coolingPlacePopup(props),
        outdoor: () => coolingPlacePopup(props),
        shadows: () => `Solar elevation: ${number(props.solar_alt)}° · Azimuth: ${number(props.solar_az)}°`,
        "tree-shadows": () => `Solar elevation: ${number(props.solar_alt)}° · Azimuth: ${number(props.solar_az)}°`,
        villages: () => `${escapeHtml(props.district)} ${escapeHtml(props.village)} · ${number(props[document.getElementById("show-income").checked ? "med_inc_k" : "pop_0_12"], 0)}`,
      };
      new maplibregl.Popup({ maxWidth: "340px" }).setLngLat(event.lngLat)
        .setHTML(popups[feature.layer.id]()).addTo(view);
    });
    return view;
  }

  function followFlatMap() {
    if (!active) return;
    const center = map.getCenter();
    renderer.jumpTo({ center: [center.lng, center.lat], zoom: map.getZoom() - 1 });
  }

  toggle.addEventListener("click", async () => {
    if (active) {
      const center = renderer.getCenter();
      active = false;
      container.hidden = true;
      flatContainer.style.visibility = "";
      flatContainer.inert = false;
      map.invalidateSize({ pan: false });
      map.setView([center.lat, center.lng], renderer.getZoom() + 1);
      toggle.setAttribute("aria-pressed", "false");
      toggle.textContent = "3D view";
      return;
    }
    toggle.disabled = true;
    try {
      await loadLibrary();
      container.hidden = false;
      renderer ??= createRenderer();
      active = true;
      flatContainer.style.visibility = "hidden";
      flatContainer.inert = true;
      renderer.resize();
      followFlatMap();
      if (!hasOpened && !buildings.checked) {
        buildings.checked = true;
        buildings.dispatchEvent(new Event("change"));
      }
      hasOpened = true;
      toggle.setAttribute("aria-pressed", "true");
      toggle.textContent = "2D view";
      refresh();
    } catch (error) {
      active = false;
      container.hidden = true;
      flatContainer.style.visibility = "";
      flatContainer.inert = false;
      handleError(error);
    } finally {
      toggle.disabled = false;
    }
  });
  map.on("layeradd layerremove baselayerchange", refresh);
  map.on("moveend", followFlatMap);
  map.on("parkselected", ({ center, properties }) => {
    if (!active) return;
    new maplibregl.Popup({ maxWidth: "340px" }).setLngLat([center.lng, center.lat])
      .setHTML(parkPopup(properties)).addTo(renderer);
  });
  document.querySelectorAll(".metric-button").forEach((button) => button.addEventListener("click", refresh));
})();
