import { useEffect, useState } from 'react';
import { Box, Plus } from 'lucide-react';
import { getProductPricingDisplay } from '../../services/productModel';

export default function PosProductCard({ product, imageUrl, quantity = 0, outOfStock = false, lowStock = false, onAdd }) {
  const isService = product?.type === 'servicio';
  const isVirtual = product?.inventoryType === 'VIRTUAL';
  const isUnavailable = Boolean(outOfStock && !isService && !isVirtual);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [imageUrl]);

  const showPlaceholder = !imageUrl || imageUrl === '/product.svg' || imgFailed;
  const skuLabel = product?.sku || product?.code || (isService ? 'SERVICIO' : 'SIN SKU');
  const pricing = getProductPricingDisplay(product);
  const priceValue = pricing.priceWithTax.toFixed(2);

  const dotColorClass = isUnavailable
    ? 'bg-[#E11D48]'
    : lowStock
      ? 'bg-[#D97706]'
      : 'bg-[#16A34A]';

  const stockTitle = isService
    ? 'Servicio disponible'
    : isVirtual
      ? 'Producto virtual (sin límite de stock)'
      : isUnavailable
        ? 'Sin stock disponible'
        : `Stock disponible: ${Number(product?.stock ?? 0)}`;

  return (
    <button
      type="button"
      disabled={isUnavailable}
      onClick={onAdd}
      title={`${product?.name || ''} — ${stockTitle}`}
      aria-label={`Agregar ${product?.name || 'producto'}`}
      className={`group relative w-full text-left rounded-[14px] bg-white border p-1.5 flex flex-col justify-between transition-all select-none ${
        isUnavailable
          ? 'border-[#E8ECEA] cursor-not-allowed'
          : quantity > 0
            ? 'border-[#0B996F] ring-1 ring-[#0B996F]/25 cursor-pointer hover:shadow-[0_4px_14px_rgba(11,153,111,0.14)] active:scale-[0.985]'
            : 'border-[#E3E3E3] cursor-pointer hover:border-[#0B996F] hover:shadow-[0_4px_14px_rgba(11,153,111,0.10)] active:scale-[0.985]'
      }`}
    >
      {/* Botón / Contador circular flotante en esquina superior derecha (Estilo Brevo) */}
      <span
        aria-hidden="true"
        className={`absolute -top-2 -right-2 z-20 w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center text-white font-extrabold text-xs tabular-nums ring-2 ring-white transition-transform ${
          isUnavailable
            ? 'bg-[#0B996F]/45'
            : quantity > 0
              ? 'bg-[#004227] scale-105'
              : 'bg-[#0B996F] group-hover:bg-[#02835c] group-hover:scale-105'
        }`}
      >
        {quantity > 0 ? quantity : <Plus size={16} strokeWidth={2.5} />}
      </span>

      {/* Contenedor de imagen / placeholder */}
      <div className="relative w-full aspect-[4/3] rounded-[10px] overflow-hidden bg-[#F4F7F5] flex items-center justify-center shrink-0">
        {/* Píldora flotante de SKU + punto indicador de stock */}
        <span className="absolute top-1.5 left-1.5 z-10 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/88 backdrop-blur-sm border border-black/5 max-w-[78%]">
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColorClass}`} />
          <span className="text-[10px] font-bold tracking-tight uppercase truncate text-[#4B5563]">
            {skuLabel}
          </span>
        </span>

        {showPlaceholder ? (
          <div className="w-full h-full flex items-center justify-center bg-[#F3F6F5]">
            <Box
              size={46}
              strokeWidth={1.15}
              className={`text-[#8FA0B5] ${isUnavailable ? 'opacity-35' : ''}`}
            />
          </div>
        ) : (
          <img
            src={imageUrl}
            alt={product?.name || ''}
            loading="lazy"
            className={`w-full h-full object-cover transition-transform duration-200 ${
              isUnavailable ? 'opacity-25 grayscale-[25%]' : 'group-hover:scale-[1.03]'
            }`}
            onError={() => setImgFailed(true)}
          />
        )}

        {/* Etiqueta centrada SIN STOCK */}
        {isUnavailable && (
          <div className="absolute inset-0 flex items-center justify-center bg-white/35 pointer-events-none">
            <span className="text-[11px] font-extrabold tracking-wider uppercase text-[#004227]">
              SIN STOCK
            </span>
          </div>
        )}
      </div>

      {/* Pie de tarjeta: Nombre (hasta 2 líneas) + Precio */}
      <div className="flex items-end justify-between gap-2 px-1.5 pt-2 pb-1 min-h-[42px]">
        <span
          className={`text-[12px] leading-[1.25] font-medium line-clamp-2 flex-1 ${
            isUnavailable ? 'text-[#9CA3AF]' : 'text-[#1F2937]'
          }`}
        >
          {product?.name || 'Producto sin nombre'}
        </span>
        <span
          className={`text-[14px] sm:text-[15px] font-extrabold tabular-nums tracking-tight shrink-0 ${
            isUnavailable ? 'text-[#E15B64]' : 'text-[#0B996F]'
          }`}
        >
          ${priceValue}
        </span>
      </div>
    </button>
  );
}
