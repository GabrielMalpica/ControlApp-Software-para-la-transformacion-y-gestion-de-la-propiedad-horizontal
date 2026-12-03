jQuery(function ($) {
  if (typeof CLMK_SELECTOR === "undefined") return;

  var $contenedor = $("#clmk-lista-operarios");
  var $date = $("#clsr_date");
  var $status = $("#clmk-selector-status");

  function slotSeleccionado() {
    return $('input[name="clsr_slot"]:checked').val() || "";
  }

  function cargarOperarios() {
    var fecha = $date.val();
    var slot = slotSeleccionado();
    if (!fecha) return;

    $status.text(CLMK_SELECTOR.messages.cargando);
    $contenedor.empty();

    var url = new URL(CLMK_SELECTOR.availabilityUrl, window.location.origin);
    url.searchParams.set("fecha", fecha);
    if (slot) url.searchParams.set("slot", slot);

    fetch(url.toString(), { headers: { Accept: "application/json" } })
      .then(function (response) {
        return response.json();
      })
      .then(function (operarios) {
        if (!Array.isArray(operarios) || operarios.length === 0) {
          $status.text(CLMK_SELECTOR.messages.sinOperarios);
          return;
        }
        $status.text("");
        operarios.forEach(function (operario) {
          var $label = $("<label>").css({ display: "block", margin: "8px 0" });
          var $radio = $("<input>").attr({
            type: "radio",
            name: "clmk_operario_id",
            value: operario.id,
          });
          var estrellas =
            operario.calificacion_promedio !== null
              ? "⭐ " + operario.calificacion_promedio + " (" + operario.num_calificaciones + ")"
              : CLMK_SELECTOR.messages.sinCalificaciones;
          $label.append($radio).append(
            " " + operario.nombre + (operario.verificado ? " ✅" : "") + " — " + estrellas
          );
          $contenedor.append($label);
        });
      })
      .catch(function () {
        $status.text(CLMK_SELECTOR.messages.error);
      });
  }

  $date.on("change", cargarOperarios);
  $('input[name="clsr_slot"]').on("change", cargarOperarios);

  if ($date.val()) cargarOperarios();
});
