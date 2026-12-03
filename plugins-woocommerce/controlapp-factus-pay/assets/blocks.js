/* Registro del metodo "Pago con QR" en el checkout por bloques de WooCommerce.
 * Sin build: usa las globales que WooCommerce expone (wc.wcBlocksRegistry, wp.element). */
(function () {
  var registry = window.wc && window.wc.wcBlocksRegistry;
  var settings = window.wc && window.wc.wcSettings;
  if (!registry || !settings || !window.wp || !window.wp.element) return;

  var datos = settings.getSetting('controlapp_factus_data', {});
  var h = window.wp.element.createElement;
  var decode = window.wp.htmlEntities ? window.wp.htmlEntities.decodeEntities : function (t) { return t; };
  var titulo = decode(datos.title || 'Pago con QR');

  var Contenido = function () {
    return h('p', null, decode(datos.description || ''));
  };
  var Etiqueta = function (props) {
    var PaymentMethodLabel = props.components.PaymentMethodLabel;
    return h(PaymentMethodLabel, { text: titulo });
  };

  registry.registerPaymentMethod({
    name: 'controlapp_factus',
    label: h(Etiqueta, null),
    content: h(Contenido, null),
    edit: h(Contenido, null),
    ariaLabel: titulo,
    // El QR y la llave Bre-B se muestran despues, en la pagina de pago del pedido.
    placeOrderButtonLabel: decode(datos.botonPedido || 'Continuar al pago'),
    supports: { features: datos.supports || ['products'] },
    // Factus solo cobra entre un minimo y un maximo (COP): fuera de ese rango
    // el metodo no se ofrece (el servidor lo valida igual).
    canMakePayment: function (args) {
      var totales = args && args.cartTotals;
      if (!totales) return true;
      var menor = Number(totales.currency_minor_unit || 0);
      var total = Number(totales.total_price) / Math.pow(10, menor);
      return total >= (datos.minimo || 0) && total <= (datos.maximo || Infinity);
    },
  });
})();
