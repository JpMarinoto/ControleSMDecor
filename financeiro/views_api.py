"""
API REST para o frontend React (Financial Control System).
"""
import json
import os
import urllib.parse
from datetime import date, datetime
from zoneinfo import ZoneInfo
from django.utils import timezone
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from django.db.models import Sum, F, Q, Value, DecimalField, ExpressionWrapper, OuterRef, Subquery
from django.db.models.functions import Coalesce
from rest_framework import status
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.parsers import JSONParser

import math
from decimal import Decimal, InvalidOperation
from .models import (
    Cliente,
    Fornecedor,
    Produto,
    CategoriaProduto,
    Venda,
    ItemVenda,
    Pagamento,
    PrecoClienteProduto,
    CompraProduto,
    ProdutoInsumo,
    OrdemCompra,
    PagamentoFornecedor,
    MovimentoCaixa,
    ContaBanco,
    MovimentoBanco,
    DividaGeral,
    OutrosAReceber,
    LogSistema,
    AjusteEstoqueProduto,
    Funcionario,
    FuncionarioHoraExtra,
    FuncionarioPagamento,
    RegistroImpressao,
    PrecificacaoShopee,
    PrecificacaoTiktok,
    ShopeeLoja,
    PecaTerceirizada,
    RetornoTerceirizacaoHistorico,
)
from .serializers import (
    ClienteSerializer,
    FornecedorSerializer,
    ProdutoSerializer,
    CategoriaSerializer,
    ContaBancoSerializer,
    VendaSerializer,
    OrdemCompraSerializer,
    ItemCompraProdutoSerializer,
    CompraSerializer,
    _lancamento_iso_datetime_br,
    RegistroImpressaoListSerializer,
    RegistroImpressaoDetailSerializer,
)


def _safe_float(x):
    """Converte para float garantindo valor finito (evita Infinity no JSON que quebra o parse no frontend)."""
    try:
        f = float(x)
        return f if math.isfinite(f) else 0.0
    except (TypeError, ValueError):
        return 0.0


def _cliente_tem_historico(cliente):
    return (
        cliente.vendas.exists()
        or cliente.pagamentos.exists()
        or cliente.precos_produtos.exists()
    )


def _fornecedor_tem_historico(fornecedor):
    return (
        fornecedor.compras_produtos.exists()
        or fornecedor.pagamentos_feitos.exists()
        or fornecedor.ordens_compra.exists()
    )


def _produto_tem_historico(produto):
    return (
        CompraProduto.objects.filter(produto=produto).exists()
        or AjusteEstoqueProduto.objects.filter(produto=produto).exists()
        or ProdutoInsumo.objects.filter(insumo=produto).exists()
        or ItemVenda.objects.filter(produto=produto).exists()
    )


def _categoria_tem_historico(categoria):
    return categoria.produtos.exists()


def _conta_tem_historico(conta):
    return (
        conta.movimentacoes.exists()
        or conta.pagamentos_cliente.exists()
        or conta.pagamentos_fornecedor.exists()
    )


def _inativar_cadastro(request, obj, entidade_log):
    """Sempre inativa (nunca apaga) — histórico e consulta futura preservados."""
    nome = getattr(obj, 'nome', str(obj))
    pk = obj.pk
    if getattr(obj, 'ativo', True) is False:
        return Response(status=status.HTTP_204_NO_CONTENT)
    obj.ativo = False
    obj.save(update_fields=['ativo'])
    _api_log(
        request,
        "Inativar",
        entidade_log,
        f"{entidade_log} inativado: {nome} (ID {pk})",
    )
    return Response(status=status.HTTP_204_NO_CONTENT)


def _excluir_cadastro_preservando_historico(request, obj, entidade_log, tem_historico_fn):
    """Inativa se houver histórico; apaga só registros nunca usados.
    Cliente/Fornecedor usam _inativar_cadastro (sempre soft-delete).
    """
    nome = getattr(obj, 'nome', str(obj))
    pk = obj.pk
    if tem_historico_fn(obj):
        obj.ativo = False
        obj.save(update_fields=['ativo'])
        _api_log(
            request,
            "Inativar",
            entidade_log,
            f"{entidade_log} inativado (histórico preservado): {nome} (ID {pk})",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)
    obj.delete()
    _api_log(request, "Excluir", entidade_log, f"{entidade_log} excluído: {nome} (ID {pk})")
    return Response(status=status.HTTP_204_NO_CONTENT)


def _int_quantidade_item(qtd):
    """
    Quantidade inteira (compras/itens): JSON pode chegar como float com ruído binário
    (ex.: 2999.9999999999995), onde int() trunca para 2999.
    """
    if qtd is None:
        raise ValueError
    if isinstance(qtd, bool):
        raise ValueError
    if isinstance(qtd, int):
        return qtd
    try:
        return int(round(float(qtd)))
    except (TypeError, ValueError, OverflowError):
        raise ValueError


def _parse_preco_unitario_venda(preco_enviado, preco_cadastro_produto):
    """Preço unitário em venda: None usa cadastro; senão Decimal(str) para não perder casas nem herdar ruído de float JSON."""
    if preco_enviado is None:
        return preco_cadastro_produto
    try:
        p = Decimal(str(preco_enviado).replace(',', '.'))
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError('preço inválido')
    if p < 0:
        raise ValueError('preço negativo')
    return p


def _api_log(request, acao, tabela, detalhes=""):
    """Registra ação nos logs do sistema (usado pela API)."""
    user = None
    if request and getattr(request, "user", None) and getattr(request.user, "is_authenticated", False):
        user = request.user
    LogSistema.objects.create(usuario=user, acao=acao, tabela=tabela, detalhes=detalhes or "")


def _exigir_motivo_exclusao(request):
    """Motivo/observação obrigatória no corpo JSON do DELETE (mín. 3 caracteres).

    Compatibilidade: aceita `motivo` (antigo) e `observacao` (novo).
    """
    data = request.data if hasattr(request, 'data') and request.data is not None else {}
    if not isinstance(data, dict):
        data = {}
    motivo = (data.get('observacao') or data.get('motivo') or '').strip()
    if len(motivo) < 3:
        return None, Response(
            {'observacao': ['Informe o motivo/observação (mínimo 3 caracteres).']},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return motivo, None


def _exigir_senha_e_observacao_compra(request, min_obs=5):
    """Exige senha do usuário autenticado + observação para auditoria."""
    data = request.data if hasattr(request, 'data') and request.data is not None else {}
    if not isinstance(data, dict):
        data = {}
    if not getattr(request.user, 'is_authenticated', False):
        return None, None, Response(
            {'detail': 'É necessário estar autenticado para alterar compras.'},
            status=status.HTTP_401_UNAUTHORIZED,
        )
    password = (data.get('password') or '').strip()
    observacao = (data.get('observacao') or '').strip()
    if not password:
        return None, None, Response(
            {'password': ['Informe sua senha para confirmar a alteração.']},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if len(observacao) < min_obs:
        return None, None, Response(
            {'observacao': [f'Informe a observação (mínimo {min_obs} caracteres).']},
            status=status.HTTP_400_BAD_REQUEST,
        )
    if not request.user.check_password(password):
        return None, None, Response(
            {'password': ['Senha incorreta.']},
            status=status.HTTP_400_BAD_REQUEST,
        )
    return password, observacao, None


def _set_ultima_alteracao_ordem(ordem_pk, observacao):
    """Grava observação e horário na ordem para exibição discreta (tooltip) no frontend."""
    if not ordem_pk:
        return
    obs = (observacao or '').strip()[:2000]
    OrdemCompra.objects.filter(pk=ordem_pk).update(
        ultima_alteracao_observacao=obs,
        ultima_alteracao_em=timezone.now(),
    )


def _normalizar_numero_venda_fornecedor(val):
    if val is None:
        return ''
    return str(val).strip()[:64]


def _validar_numero_venda_fornecedor_unico(fornecedor, numero, exclude_ordem_id=None):
    """Impede duas ordens ativas do mesmo fornecedor com o mesmo nº de venda."""
    numero = _normalizar_numero_venda_fornecedor(numero)
    if not numero:
        return None
    qs = OrdemCompra.objects.filter(
        fornecedor=fornecedor,
        cancelada=False,
        numero_venda_fornecedor__iexact=numero,
    )
    if exclude_ordem_id is not None:
        qs = qs.exclude(pk=exclude_ordem_id)
    if qs.exists():
        existente = qs.first()
        return Response(
            {
                'numero_venda_fornecedor': [
                    f'Já existe a ordem #{existente.id} ativa com este número para este fornecedor.',
                ],
            },
            status=status.HTTP_400_BAD_REQUEST,
        )
    return None


def _resolve_compra_linha_por_pk(pk, tipo_hint=None):
    """Resolve linha de CompraProduto pelo pk. tipo_hint é ignorado (legado material/produto)."""
    try:
        pk_int = int(pk)
    except (ValueError, TypeError):
        return None, None
    prod = (
        CompraProduto.objects.select_related('fornecedor', 'produto', 'ordem')
        .filter(pk=pk_int)
        .first()
    )
    if prod:
        return prod, 'produto'
    return None, None


def _produto_elegivel_compra(produto, fornecedor_id=None):
    """Produto comprável: ativo, não fabricado, com fornecedor; se fornecedor_id, deve bater."""
    if not produto.ativo or produto.fabricado:
        return False
    if not produto.fornecedor_id:
        return False
    if fornecedor_id is not None and int(produto.fornecedor_id) != int(fornecedor_id):
        return False
    # insumos, revenda ou qualquer não-fabricado com fornecedor
    return True


def _material_shape(p):
    """JSON compatível com o antigo MaterialSerializer (proxy sobre Produto)."""
    fab = p.preco_fabricacao
    return {
        'id': p.id,
        'ativo': bool(p.ativo),
        'nome': p.nome,
        'precoUnitarioBase': _safe_float(p.preco_custo),
        'preco_unitario_base': _safe_float(p.preco_custo),
        'precoFabricacao': _safe_float(fab) if fab is not None else None,
        'preco_fabricacao': _safe_float(fab) if fab is not None else None,
        'estoque_atual': int(p.estoque_atual or 0),
        'categoria': p.categoria_id,
        'fornecedor_padrao': p.fornecedor_id,
        'fornecedor_padrao_nome': (p.fornecedor.nome if p.fornecedor_id and p.fornecedor else None),
        'descricao': p.descricao or '',
    }


# --- Clientes ---
@method_decorator(csrf_exempt, name='dispatch')
class ClienteListCreate(APIView):
    def get(self, request):
        from datetime import datetime
        incluir_inativos = request.GET.get('incluir_inativos', '').strip() == '1'
        qs = Cliente.objects.all().order_by('nome')
        if not incluir_inativos:
            qs = qs.filter(ativo=True)
        data_inicio = request.GET.get('data_inicio', '').strip()
        data_fim = request.GET.get('data_fim', '').strip()
        if data_inicio and data_fim:
            try:
                di = datetime.strptime(data_inicio[:10], '%Y-%m-%d').date()
                df = datetime.strptime(data_fim[:10], '%Y-%m-%d').date()
                from django.db.models import Exists, OuterRef
                vendas_no_periodo = Venda.objects.filter(
                    cliente_id=OuterRef('pk'), cancelada=False,
                    data_venda__date__gte=di, data_venda__date__lte=df
                )
                qs = qs.annotate(tem_venda_periodo=Exists(vendas_no_periodo)).filter(tem_venda_periodo=True)
            except (ValueError, TypeError):
                pass
        serializer = ClienteSerializer(qs, many=True)
        out = list(serializer.data)
        for i, c in enumerate(qs):
            out[i]['saldo_devedor'] = float(c.saldo_devedor)
        return Response(out)

    def post(self, request):
        serializer = ClienteSerializer(data=request.data)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Criar", "Cliente", f"Cliente criado: {serializer.data.get('nome', '')}")
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class ClienteDetail(APIView):
    def get_object(self, pk):
        return Cliente.objects.get(pk=pk)

    def get(self, request, pk):
        obj = self.get_object(pk)
        serializer = ClienteSerializer(obj)
        return Response(serializer.data)

    def put(self, request, pk):
        obj = self.get_object(pk)
        serializer = ClienteSerializer(obj, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Editar", "Cliente", f"Cliente ID {pk} atualizado: {obj.nome}")
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        obj = self.get_object(pk)
        return _inativar_cadastro(request, obj, "Cliente")

    def patch(self, request, pk):
        obj = self.get_object(pk)
        if request.data.get('ativo') is False:
            obj.ativo = False
            obj.save()
            _api_log(request, "Inativar", "Cliente", f"Cliente inativado: {obj.nome} (ID {pk})")
        elif request.data.get('ativo') is True:
            obj.ativo = True
            obj.save()
            _api_log(request, "Reativar", "Cliente", f"Cliente reativado: {obj.nome} (ID {pk})")
        serializer = ClienteSerializer(obj)
        return Response(serializer.data)


# --- Fornecedores ---
@method_decorator(csrf_exempt, name='dispatch')
class FornecedorListCreate(APIView):
    def get(self, request):
        # Padrão: só ativos (como clientes). Cadastro passa incluir_inativos=1 para o arquivo.
        incluir_inativos = request.GET.get('incluir_inativos', '').strip() == '1'
        apenas_ativos = request.GET.get('apenas_ativos', '').strip() == '1'
        qs = Fornecedor.objects.all().order_by('nome')
        if apenas_ativos or not incluir_inativos:
            qs = qs.filter(ativo=True)
        serializer = FornecedorSerializer(qs, many=True)
        out = list(serializer.data)
        for i, f in enumerate(qs):
            try:
                out[i]['saldo_devedor'] = float(f.saldo_devedor)
            except Exception:
                out[i]['saldo_devedor'] = 0.0
        return Response(out)

    def post(self, request):
        serializer = FornecedorSerializer(data=request.data)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Criar", "Fornecedor", f"Fornecedor criado: {serializer.data.get('nome', '')}")
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class FornecedorDetail(APIView):
    def get_object(self, pk):
        return Fornecedor.objects.get(pk=pk)

    def get(self, request, pk):
        serializer = FornecedorSerializer(self.get_object(pk))
        return Response(serializer.data)

    def put(self, request, pk):
        obj = self.get_object(pk)
        serializer = FornecedorSerializer(obj, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Editar", "Fornecedor", f"Fornecedor ID {pk} atualizado: {obj.nome}")
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        obj = self.get_object(pk)
        return _inativar_cadastro(request, obj, "Fornecedor")

    def patch(self, request, pk):
        obj = self.get_object(pk)
        if request.data.get('ativo') is False:
            obj.ativo = False
            obj.save()
            _api_log(request, "Inativar", "Fornecedor", f"Fornecedor inativado: {obj.nome} (ID {pk})")
        elif request.data.get('ativo') is True:
            obj.ativo = True
            obj.save()
            _api_log(request, "Reativar", "Fornecedor", f"Fornecedor reativado: {obj.nome} (ID {pk})")
        serializer = FornecedorSerializer(obj)
        return Response(serializer.data)


# --- Produtos ---
@method_decorator(csrf_exempt, name='dispatch')
class ProdutoListCreate(APIView):
    @staticmethod
    def _sync_insumos(produto, insumos):
        if not isinstance(insumos, list):
            return
        # Limpa e recria para manter simples e consistente
        ProdutoInsumo.objects.filter(produto=produto).delete()
        novos = []
        for item in insumos:
            if not isinstance(item, dict):
                continue
            insumo_id = item.get('insumo') if item.get('insumo') is not None else item.get('material')
            qtd = item.get('quantidade')
            if not insumo_id or qtd is None:
                continue
            try:
                insumo = Produto.objects.get(pk=int(insumo_id))
                q = Decimal(str(qtd).replace(',', '.'))
            except (Produto.DoesNotExist, ValueError, TypeError, InvalidOperation):
                continue
            if q <= 0:
                continue
            novos.append(ProdutoInsumo(produto=produto, insumo=insumo, quantidade=q))
        if novos:
            ProdutoInsumo.objects.bulk_create(novos)

    def get(self, request):
        incluir_inativos = request.GET.get('incluir_inativos', '').strip() == '1'
        qs = (
            Produto.objects.select_related('categoria', 'fornecedor')
            .prefetch_related('insumos__insumo')
            .all()
            .order_by('nome')
        )
        if not incluir_inativos:
            qs = qs.filter(ativo=True)
        serializer = ProdutoSerializer(qs, many=True)
        return Response(serializer.data)

    def post(self, request):
        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data)
        if hasattr(data, 'dict') and not isinstance(data, dict):
            data = data.dict()
        if not isinstance(data, dict):
            data = dict(data)
        insumos = data.pop('insumos', None)
        # Normaliza fornecedor vindo do front (id numérico ou string vazia)
        if 'fornecedor' in data:
            raw_f = data.get('fornecedor')
            if raw_f in ('', 'null', 'undefined', None):
                data['fornecedor'] = None
            else:
                try:
                    data['fornecedor'] = int(raw_f)
                except (TypeError, ValueError):
                    pass
        serializer = ProdutoSerializer(data=data)
        if serializer.is_valid():
            obj = serializer.save()
            self._sync_insumos(obj, insumos)
            serializer = ProdutoSerializer(obj)
            _api_log(request, "Criar", "Produto", f"Produto criado: {serializer.data.get('nome', '')}")
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class ProdutoDetail(APIView):
    def get_object(self, pk):
        return Produto.objects.get(pk=pk)

    def get(self, request, pk):
        serializer = ProdutoSerializer(self.get_object(pk))
        return Response(serializer.data)

    def put(self, request, pk):
        obj = self.get_object(pk)
        data = request.data.copy()
        insumos = data.pop('insumos', None)
        serializer = ProdutoSerializer(obj, data=data, partial=True)
        if serializer.is_valid():
            obj = serializer.save()
            if insumos is not None:
                ProdutoListCreate._sync_insumos(obj, insumos)
            serializer = ProdutoSerializer(obj)
            _api_log(request, "Editar", "Produto", f"Produto ID {pk} atualizado: {obj.nome}")
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        """Remove do cadastro (inativa). Vendas, compras e histórico permanecem ligados."""
        obj = self.get_object(pk)
        nome = obj.nome
        obj.ativo = False
        obj.save(update_fields=['ativo'])
        _api_log(
            request,
            "Inativar",
            "Produto",
            f"Produto removido do cadastro (inativado): {nome} (ID {pk})",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    def patch(self, request, pk):
        obj = self.get_object(pk)
        if request.data.get('ativo') is False:
            obj.ativo = False
            obj.save(update_fields=['ativo'])
            _api_log(request, "Inativar", "Produto", f"Produto inativado: {obj.nome} (ID {pk})")
        elif request.data.get('ativo') is True:
            obj.ativo = True
            obj.save(update_fields=['ativo'])
            _api_log(request, "Reativar", "Produto", f"Produto reativado: {obj.nome} (ID {pk})")
        serializer = ProdutoSerializer(obj)
        return Response(serializer.data)


@method_decorator(csrf_exempt, name='dispatch')
class ProdutoBulkPrecos(APIView):
    """Atualiza preco_venda, preco_custo e/ou margem_lucro_percent de vários produtos (apenas chefe)."""

    def post(self, request):
        try:
            from .views_auth import _is_chefe

            if not _is_chefe(request):
                return Response(
                    {'error': 'Apenas o chefe pode atualizar preços em massa.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
        except Exception:
            return Response(
                {'error': 'Apenas o chefe pode atualizar preços em massa.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        data = getattr(request, 'data', None) or {}
        if not isinstance(data, dict) and hasattr(request, 'body'):
            try:
                data = json.loads(request.body.decode('utf-8')) if request.body else {}
            except Exception:
                data = {}
        if not isinstance(data, dict):
            data = {}

        ids = data.get('ids')
        if not isinstance(ids, list) or len(ids) == 0:
            return Response({'error': 'Envie ids: lista de IDs de produtos.'}, status=status.HTTP_400_BAD_REQUEST)
        if len(ids) > 500:
            return Response({'error': 'No máximo 500 produtos por requisição.'}, status=status.HTTP_400_BAD_REQUEST)

        pv = data.get('preco_venda')
        pc = data.get('preco_custo')
        pm = data.get('margem_lucro_percent')
        preco_venda_val = None
        preco_custo_val = None
        margem_val = None
        if pv is not None:
            try:
                preco_venda_val = Decimal(str(pv).replace(',', '.'))
                if preco_venda_val < 0:
                    return Response({'error': 'preco_venda deve ser >= 0'}, status=status.HTTP_400_BAD_REQUEST)
            except (ValueError, TypeError, InvalidOperation):
                return Response({'error': 'preco_venda inválido'}, status=status.HTTP_400_BAD_REQUEST)
        if pc is not None:
            try:
                preco_custo_val = Decimal(str(pc).replace(',', '.'))
                if preco_custo_val < 0:
                    return Response({'error': 'preco_custo deve ser >= 0'}, status=status.HTTP_400_BAD_REQUEST)
            except (ValueError, TypeError, InvalidOperation):
                return Response({'error': 'preco_custo inválido'}, status=status.HTTP_400_BAD_REQUEST)
        if pm is not None:
            try:
                margem_val = Decimal(str(pm).replace(',', '.'))
            except (ValueError, TypeError, InvalidOperation):
                return Response({'error': 'margem_lucro_percent inválida'}, status=status.HTTP_400_BAD_REQUEST)

        if preco_venda_val is None and preco_custo_val is None and margem_val is None:
            return Response(
                {'error': 'Informe pelo menos preco_venda, preco_custo ou margem_lucro_percent.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        id_ints = []
        for x in ids:
            try:
                id_ints.append(int(x))
            except (ValueError, TypeError):
                continue
        if not id_ints:
            return Response({'error': 'Nenhum id válido.'}, status=status.HTTP_400_BAD_REQUEST)

        ok = 0
        errors = []
        for pid in id_ints:
            prod = Produto.objects.filter(pk=pid).first()
            if not prod:
                errors.append({'id': pid, 'error': 'Produto não encontrado'})
                continue
            if not prod.ativo:
                errors.append({'id': pid, 'error': 'Produto inativo no cadastro'})
                continue
            fields = []
            if preco_custo_val is not None:
                prod.preco_custo = preco_custo_val
                fields.append('preco_custo')

            q4 = Decimal('0.0001')
            if margem_val is not None:
                c = prod.preco_custo
                if c is None or c <= 0:
                    errors.append(
                        {
                            'id': pid,
                            'error': 'Preço de custo deve ser > 0 para aplicar margem %. Ajuste o custo do produto ou informe custo em massa.',
                        }
                    )
                    continue
                fator = Decimal('1') + (margem_val / Decimal('100'))
                prod.preco_venda = (c * fator).quantize(q4)
                prod.margem_lucro_percent = margem_val
                fields.extend(['preco_venda', 'margem_lucro_percent'])
            elif preco_venda_val is not None:
                prod.preco_venda = preco_venda_val
                fields.append('preco_venda')
                c = prod.preco_custo
                if c is not None and c > 0:
                    prod.margem_lucro_percent = ((prod.preco_venda / c - Decimal('1')) * Decimal('100')).quantize(
                        Decimal('0.0001')
                    )
                    fields.append('margem_lucro_percent')
            elif preco_custo_val is not None:
                c = prod.preco_custo
                if c is not None and c > 0:
                    prod.margem_lucro_percent = ((prod.preco_venda / c - Decimal('1')) * Decimal('100')).quantize(
                        Decimal('0.0001')
                    )
                    fields.append('margem_lucro_percent')

            prod.save(update_fields=list(dict.fromkeys(fields)))
            ok += 1

        _api_log(request, 'Editar', 'Produto', f'Preços em massa: {ok} produto(s) atualizado(s)')
        return Response({'ok': ok, 'failed': len(errors), 'errors': errors}, status=status.HTTP_200_OK)


@method_decorator(csrf_exempt, name='dispatch')
class MaterialBulkPrecos(APIView):
    """Atualiza preco_custo e/ou preco_fabricacao de produtos — proxy legado /materiais."""

    def post(self, request):
        try:
            from .views_auth import _is_chefe

            if not _is_chefe(request):
                return Response(
                    {'error': 'Apenas o chefe pode atualizar preços em massa.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
        except Exception:
            return Response(
                {'error': 'Apenas o chefe pode atualizar preços em massa.'},
                status=status.HTTP_403_FORBIDDEN,
            )

        data = getattr(request, 'data', None) or {}
        if not isinstance(data, dict) and hasattr(request, 'body'):
            try:
                data = json.loads(request.body.decode('utf-8')) if request.body else {}
            except Exception:
                data = {}
        if not isinstance(data, dict):
            data = {}

        ids = data.get('ids')
        if not isinstance(ids, list) or len(ids) == 0:
            return Response({'error': 'Envie ids: lista de IDs de materiais.'}, status=status.HTTP_400_BAD_REQUEST)
        if len(ids) > 500:
            return Response({'error': 'No máximo 500 materiais por requisição.'}, status=status.HTTP_400_BAD_REQUEST)

        has_base = 'preco_unitario_base' in data or 'precoUnitarioBase' in data
        has_fab = 'preco_fabricacao' in data or 'precoFabricacao' in data
        if not has_base and not has_fab:
            return Response(
                {
                    'error': 'Informe preco_unitario_base e/ou preco_fabricacao (null zera o preço de fabricação).',
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        preco_base_val = None
        if has_base:
            raw = data.get('preco_unitario_base', data.get('precoUnitarioBase'))
            try:
                preco_base_val = Decimal(str(raw).replace(',', '.'))
                if preco_base_val < 0:
                    return Response({'error': 'preço base deve ser >= 0'}, status=status.HTTP_400_BAD_REQUEST)
            except (ValueError, TypeError, InvalidOperation):
                return Response({'error': 'preço base inválido'}, status=status.HTTP_400_BAD_REQUEST)

        preco_fab_val = None
        if has_fab:
            rawf = data.get('preco_fabricacao', data.get('precoFabricacao'))
            if rawf is None:
                preco_fab_val = None
            else:
                try:
                    preco_fab_val = Decimal(str(rawf).replace(',', '.'))
                    if preco_fab_val < 0:
                        return Response({'error': 'preço fabricação deve ser >= 0'}, status=status.HTTP_400_BAD_REQUEST)
                except (ValueError, TypeError, InvalidOperation):
                    return Response({'error': 'preço fabricação inválido'}, status=status.HTTP_400_BAD_REQUEST)

        id_ints = []
        for x in ids:
            try:
                id_ints.append(int(x))
            except (ValueError, TypeError):
                continue
        if not id_ints:
            return Response({'error': 'Nenhum id válido.'}, status=status.HTTP_400_BAD_REQUEST)

        ok = 0
        errors = []
        for mid in id_ints:
            mat = Produto.objects.filter(pk=mid).first()
            if not mat:
                errors.append({'id': mid, 'error': 'Produto não encontrado'})
                continue
            fields = []
            if has_base:
                mat.preco_custo = preco_base_val
                fields.append('preco_custo')
            if has_fab:
                mat.preco_fabricacao = preco_fab_val
                fields.append('preco_fabricacao')
            mat.save(update_fields=fields)
            ok += 1

        _api_log(request, 'Editar', 'Material', f'Preços em massa: {ok} material(is) atualizado(s)')
        return Response({'ok': ok, 'failed': len(errors), 'errors': errors}, status=status.HTTP_200_OK)


# --- Materiais (proxy: Produto — compat legado, sem exigir eh_insumo) ---
@method_decorator(csrf_exempt, name='dispatch')
class MaterialListCreate(APIView):
    def get(self, request):
        incluir_inativos = request.GET.get('incluir_inativos', '').strip() == '1'
        qs = Produto.objects.select_related('fornecedor', 'categoria').order_by('nome')
        if not incluir_inativos:
            qs = qs.filter(ativo=True)
        return Response([_material_shape(p) for p in qs])

    def post(self, request):
        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data or {})
        if 'precoUnitarioBase' in data and 'preco_unitario_base' not in data:
            data['preco_unitario_base'] = data['precoUnitarioBase']
        if 'precoFabricacao' in data and 'preco_fabricacao' not in data:
            data['preco_fabricacao'] = data['precoFabricacao']
        nome = (data.get('nome') or '').strip()
        if not nome:
            return Response({'nome': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            preco = Decimal(str(data.get('preco_unitario_base', data.get('preco_custo', 0))).replace(',', '.'))
        except (ValueError, TypeError, InvalidOperation):
            return Response({'preco_unitario_base': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        fab = data.get('preco_fabricacao')
        preco_fab = None
        if fab is not None and fab != '':
            try:
                preco_fab = Decimal(str(fab).replace(',', '.'))
            except (ValueError, TypeError, InvalidOperation):
                return Response({'preco_fabricacao': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        forn_id = data.get('fornecedor_padrao') if data.get('fornecedor_padrao') is not None else data.get('fornecedor')
        cat_id = data.get('categoria')
        obj = Produto.objects.create(
            nome=nome,
            eh_insumo=False,
            preco_custo=preco,
            preco_fabricacao=preco_fab,
            fornecedor_id=int(forn_id) if forn_id else None,
            categoria_id=int(cat_id) if cat_id else None,
            estoque_atual=int(data.get('estoque_atual') or 0),
            descricao=(data.get('descricao') or '') or None,
            ativo=True if data.get('ativo') is None else bool(data.get('ativo')),
        )
        obj = Produto.objects.select_related('fornecedor', 'categoria').get(pk=obj.pk)
        _api_log(request, "Criar", "Material", f"Material criado: {obj.nome}")
        return Response(_material_shape(obj), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class MaterialDetail(APIView):
    def get_object(self, pk):
        return Produto.objects.select_related('fornecedor', 'categoria').get(pk=pk)

    def get(self, request, pk):
        try:
            return Response(_material_shape(self.get_object(pk)))
        except Produto.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    def put(self, request, pk):
        try:
            obj = self.get_object(pk)
        except Produto.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        data = request.data.copy() if hasattr(request.data, 'copy') else dict(request.data or {})
        if 'precoUnitarioBase' in data:
            data['preco_unitario_base'] = data['precoUnitarioBase']
        if 'precoFabricacao' in data:
            data['preco_fabricacao'] = data['precoFabricacao']
        fields = []
        if 'nome' in data and data.get('nome') is not None:
            obj.nome = str(data.get('nome')).strip()
            fields.append('nome')
        if 'preco_unitario_base' in data or 'preco_custo' in data:
            raw = data.get('preco_unitario_base', data.get('preco_custo'))
            try:
                obj.preco_custo = Decimal(str(raw).replace(',', '.'))
                fields.append('preco_custo')
            except (ValueError, TypeError, InvalidOperation):
                return Response({'preco_unitario_base': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if 'preco_fabricacao' in data:
            rawf = data.get('preco_fabricacao')
            if rawf is None or rawf == '':
                obj.preco_fabricacao = None
            else:
                try:
                    obj.preco_fabricacao = Decimal(str(rawf).replace(',', '.'))
                except (ValueError, TypeError, InvalidOperation):
                    return Response({'preco_fabricacao': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
            fields.append('preco_fabricacao')
        if 'fornecedor_padrao' in data or 'fornecedor' in data:
            forn_id = data.get('fornecedor_padrao') if 'fornecedor_padrao' in data else data.get('fornecedor')
            obj.fornecedor_id = int(forn_id) if forn_id else None
            fields.append('fornecedor')
        if 'categoria' in data:
            cat_id = data.get('categoria')
            obj.categoria_id = int(cat_id) if cat_id else None
            fields.append('categoria')
        if 'estoque_atual' in data and data.get('estoque_atual') is not None:
            try:
                obj.estoque_atual = int(data.get('estoque_atual'))
                fields.append('estoque_atual')
            except (ValueError, TypeError):
                return Response({'estoque_atual': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if 'descricao' in data:
            obj.descricao = data.get('descricao') or None
            fields.append('descricao')
        if fields:
            obj.save(update_fields=list(dict.fromkeys(fields)))
        obj = Produto.objects.select_related('fornecedor', 'categoria').get(pk=obj.pk)
        _api_log(request, "Editar", "Material", f"Material ID {pk} atualizado: {obj.nome}")
        return Response(_material_shape(obj))

    def delete(self, request, pk):
        try:
            obj = self.get_object(pk)
        except Produto.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        return _excluir_cadastro_preservando_historico(
            request, obj, "Material", _produto_tem_historico
        )

    def patch(self, request, pk):
        try:
            obj = self.get_object(pk)
        except Produto.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        if request.data.get('ativo') is False:
            obj.ativo = False
            obj.save(update_fields=['ativo'])
            _api_log(request, "Inativar", "Material", f"Material inativado: {obj.nome} (ID {pk})")
        elif request.data.get('ativo') is True:
            obj.ativo = True
            obj.save(update_fields=['ativo'])
            _api_log(request, "Reativar", "Material", f"Material reativado: {obj.nome} (ID {pk})")
        obj = Produto.objects.select_related('fornecedor', 'categoria').get(pk=obj.pk)
        return Response(_material_shape(obj))


# --- Categorias ---
@method_decorator(csrf_exempt, name='dispatch')
class CategoriaListCreate(APIView):
    def get(self, request):
        incluir_inativos = request.GET.get('incluir_inativos', '').strip() == '1'
        qs = CategoriaProduto.objects.all().order_by('tipo', 'nome')
        if not incluir_inativos:
            qs = qs.filter(ativo=True)
        serializer = CategoriaSerializer(qs, many=True)
        return Response(serializer.data)

    def post(self, request):
        serializer = CategoriaSerializer(data=request.data)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Criar", "Categoria", f"Categoria criada: {serializer.data.get('nome', '')}")
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class CategoriaDetail(APIView):
    def get_object(self, pk):
        return CategoriaProduto.objects.get(pk=pk)

    def get(self, request, pk):
        serializer = CategoriaSerializer(self.get_object(pk))
        return Response(serializer.data)

    def put(self, request, pk):
        obj = self.get_object(pk)
        serializer = CategoriaSerializer(obj, data=request.data, partial=True)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Editar", "Categoria", f"Categoria ID {pk} atualizada: {obj.nome}")
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        obj = self.get_object(pk)
        return _excluir_cadastro_preservando_historico(
            request, obj, "Categoria", _categoria_tem_historico
        )

    def patch(self, request, pk):
        obj = self.get_object(pk)
        if request.data.get('ativo') is False:
            obj.ativo = False
            obj.save(update_fields=['ativo'])
            _api_log(request, "Inativar", "Categoria", f"Categoria inativada: {obj.nome} (ID {pk})")
        elif request.data.get('ativo') is True:
            obj.ativo = True
            obj.save(update_fields=['ativo'])
            _api_log(request, "Reativar", "Categoria", f"Categoria reativada: {obj.nome} (ID {pk})")
        serializer = CategoriaSerializer(obj)
        return Response(serializer.data)


# --- Contas (ContaBanco) ---
@method_decorator(csrf_exempt, name='dispatch')
class ContaListCreate(APIView):
    def get(self, request):
        incluir_inativos = request.GET.get('incluir_inativos', '').strip() == '1'
        qs = ContaBanco.objects.all().order_by('nome')
        if not incluir_inativos:
            qs = qs.filter(ativo=True)
        serializer = ContaBancoSerializer(qs, many=True)
        return Response(serializer.data)

    def post(self, request):
        data = request.data.copy()
        if 'saldo' in data and 'saldo_atual' not in data:
            data['saldo_atual'] = data['saldo']
        serializer = ContaBancoSerializer(data=data)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Criar", "ContaBanco", f"Conta criada: {serializer.data.get('nome', '')}")
            return Response(serializer.data, status=status.HTTP_201_CREATED)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class ContaDetail(APIView):
    def get_object(self, pk):
        return ContaBanco.objects.get(pk=pk)

    def get(self, request, pk):
        serializer = ContaBancoSerializer(self.get_object(pk))
        return Response(serializer.data)

    def put(self, request, pk):
        obj = self.get_object(pk)
        data = request.data.copy()
        if 'saldo' in data:
            data['saldo_atual'] = data['saldo']
        serializer = ContaBancoSerializer(obj, data=data, partial=True)
        if serializer.is_valid():
            serializer.save()
            _api_log(request, "Editar", "ContaBanco", f"Conta ID {pk} atualizada: {obj.nome}")
            return Response(serializer.data)
        return Response(serializer.errors, status=status.HTTP_400_BAD_REQUEST)

    def delete(self, request, pk):
        obj = self.get_object(pk)
        return _excluir_cadastro_preservando_historico(
            request, obj, "ContaBanco", _conta_tem_historico
        )

    def patch(self, request, pk):
        obj = self.get_object(pk)
        if request.data.get('ativo') is False:
            obj.ativo = False
            obj.save(update_fields=['ativo'])
            _api_log(request, "Inativar", "ContaBanco", f"Conta inativada: {obj.nome} (ID {pk})")
        elif request.data.get('ativo') is True:
            obj.ativo = True
            obj.save(update_fields=['ativo'])
            _api_log(request, "Reativar", "ContaBanco", f"Conta reativada: {obj.nome} (ID {pk})")
        serializer = ContaBancoSerializer(obj)
        return Response(serializer.data)


# --- Vendas ---
@method_decorator(csrf_exempt, name='dispatch')
class VendaListCreate(APIView):
    def get(self, request):
        # Por padrão retorna todas (ativas e canceladas) para histórico
        apenas_ativas = request.GET.get('apenas_ativas', '').strip() == '1'
        qs = Venda.objects.select_related('cliente').prefetch_related('itens').order_by('-data_lancamento', '-id')
        if apenas_ativas:
            qs = qs.filter(cancelada=False)
        serializer = VendaSerializer(qs, many=True)
        return Response(serializer.data)

    def post(self, request):
        data = request.data.copy()
        cliente_id = data.get('cliente')
        if not cliente_id:
            return Response({'cliente': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        itens = data.get('itens', [])
        if not itens:
            return Response({'itens': ['Pelo menos um item']}, status=status.HTTP_400_BAD_REQUEST)
        from .models import ItemVenda
        try:
            cliente = Cliente.objects.get(pk=cliente_id)
        except Cliente.DoesNotExist:
            return Response({'cliente': ['Não encontrado']}, status=status.HTTP_400_BAD_REQUEST)
        if not cliente.ativo:
            return Response(
                {'cliente': ['Cliente inativo no cadastro; reative ou escolha outro cliente.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data_raw = data.get('data') or data.get('data_venda')
        data_enviada = _parse_data_request(data_raw)
        if data_enviada:
            tz_br = ZoneInfo('America/Sao_Paulo')
            data_hora_venda = datetime.combine(
                data_enviada, datetime.min.time().replace(hour=12, minute=0, second=0, microsecond=0), tzinfo=tz_br
            )
        else:
            _, data_hora_venda = _data_hora_negocio()
        obs_txt = (data.get('observacao') or '').strip() if isinstance(data.get('observacao'), str) else ''
        if not obs_txt and data.get('observacao'):
            obs_txt = str(data.get('observacao')).strip()
        for item in itens:
            prod_id = item.get('produto') or item.get('produto_id')
            if prod_id:
                try:
                    prod_chk = Produto.objects.get(pk=prod_id)
                except Produto.DoesNotExist:
                    return Response(
                        {'itens': [f'Produto id {prod_id} não encontrado.']},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if not prod_chk.ativo:
                    return Response(
                        {
                            'itens': [
                                f'Produto "{prod_chk.nome}" foi removido do cadastro e não pode ser incluído em novas vendas.'
                            ]
                        },
                        status=status.HTTP_400_BAD_REQUEST,
                    )
        venda = Venda.objects.create(cliente=cliente, data_venda=data_hora_venda, observacao=obs_txt)
        for item in itens:
            prod_id = item.get('produto') or item.get('produto_id')
            qty = item.get('quantidade', 1)
            produto = Produto.objects.get(pk=prod_id)
            try:
                preco = _parse_preco_unitario_venda(item.get('preco_unitario'), produto.preco_venda)
            except ValueError as e:
                return Response({'itens': [str(e)]}, status=status.HTTP_400_BAD_REQUEST)
            ItemVenda.objects.create(
                venda=venda,
                produto_id=prod_id,
                quantidade=qty,
                preco_unitario=preco,
                preco_custo_unitario=produto.preco_custo,
            )
        total = sum(i.get("quantidade", 1) * float(i.get("preco_unitario", 0)) for i in itens)
        _api_log(request, "Criar", "Venda", f"Venda #{venda.id} - Cliente {cliente.nome} (ID {cliente_id}) - Total R$ {total:.2f}")
        serializer = VendaSerializer(venda)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class VendaDetail(APIView):
    def get_object(self, pk):
        return Venda.objects.select_related('cliente').prefetch_related('itens__produto').get(pk=pk)

    def get(self, request, pk):
        venda = self.get_object(pk)
        serializer = VendaSerializer(venda)
        return Response(serializer.data)

    def patch(self, request, pk):
        venda = self.get_object(pk)
        data = request.data or {}
        if data.get('cancelada') is True:
            venda.cancelada = True
            venda.save(update_fields=['cancelada'])
            _api_log(request, "Cancelar", "Venda", f"Venda #{pk} cancelada (permanece no banco para histórico)")
            return Response(VendaSerializer(venda).data)

        if 'marcada_paga' in data:
            try:
                from .views_auth import _is_chefe
                if not _is_chefe(request):
                    return Response(
                        {'error': 'Apenas o chefe pode marcar vendas como pagas.'},
                        status=status.HTTP_403_FORBIDDEN,
                    )
            except Exception:
                return Response(
                    {'error': 'Apenas o chefe pode marcar vendas como pagas.'},
                    status=status.HTTP_403_FORBIDDEN,
                )
            venda.marcada_paga = bool(data.get('marcada_paga'))
            venda.save(update_fields=['marcada_paga'])
            cn = venda.cliente.nome if getattr(venda, 'cliente', None) else 'Cliente'
            est = 'marcada como paga' if venda.marcada_paga else 'desmarcada (em aberto)'
            _api_log(
                request,
                'Editar',
                'Venda',
                f'Cliente «{cn}» — Venda nº {venda.id} — {est}',
            )
            return Response(VendaSerializer(venda).data)

        data_raw = data.get('data') or data.get('data_venda')
        if data_raw:
            data_enviada = _parse_data_request(str(data_raw).strip())
            if not data_enviada:
                return Response(
                    {'data': ['Data inválida. Use YYYY-MM-DD.']},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            tz_br = ZoneInfo('America/Sao_Paulo')
            venda.data_venda = datetime.combine(
                data_enviada,
                datetime.min.time().replace(hour=12, minute=0, second=0, microsecond=0),
                tzinfo=tz_br,
            )
            venda.save(update_fields=['data_venda'])
            _api_log(
                request,
                "Editar",
                "Venda",
                f"Venda #{pk} - data da venda alterada para {data_enviada.isoformat()}",
            )
        return Response(VendaSerializer(venda).data)

    def delete(self, request, pk):
        """Soft delete: marca a venda como cancelada em vez de apagar."""
        motivo, err = _exigir_motivo_exclusao(request)
        if err:
            return err
        venda = self.get_object(pk)
        venda.cancelada = True
        venda.save()
        _api_log(
            request,
            "Cancelar",
            "Venda",
            f"Venda #{pk} cancelada (exclusão lógica). Motivo: {motivo}",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class VendaAddItem(APIView):
    def post(self, request, pk):
        venda = Venda.objects.get(pk=pk)
        prod_id = request.data.get('produto') or request.data.get('produto_id')
        qty = request.data.get('quantidade', 1)
        preco = request.data.get('preco_unitario')
        if not prod_id:
            return Response({'produto': ['Obrigatório.']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            produto = Produto.objects.get(pk=prod_id)
        except Produto.DoesNotExist:
            return Response({'produto': ['Produto não encontrado.']}, status=status.HTTP_400_BAD_REQUEST)
        if not produto.ativo:
            return Response(
                {
                    'produto': [
                        f'Produto "{produto.nome}" foi removido do cadastro e não pode ser adicionado à venda.'
                    ]
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            preco = _parse_preco_unitario_venda(preco, produto.preco_venda)
        except ValueError:
            return Response({'preco_unitario': ['Preço inválido.']}, status=status.HTTP_400_BAD_REQUEST)
        # preco_unitario gravado na linha; alterar Produto.preco_venda depois não mexe neste registro.
        ItemVenda.objects.create(
            venda=venda,
            produto_id=prod_id,
            quantidade=qty,
            preco_unitario=preco,
            preco_custo_unitario=produto.preco_custo,
        )
        _api_log(request, "Editar", "Venda", f"Venda #{pk} - item adicionado (produto {prod_id}, qtd {qty})")
        venda = Venda.objects.select_related('cliente').prefetch_related('itens__produto').get(pk=pk)
        serializer = VendaSerializer(venda)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class VendaItemDetail(APIView):
    def patch(self, request, pk, item_pk):
        # Apenas chefe pode alterar itens de venda já feita
        if not getattr(getattr(request, "user", None), "is_authenticated", False):
            return Response({"error": "Não autenticado."}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            from .views_auth import _is_chefe
            is_chefe = _is_chefe(request)
        except Exception:
            is_chefe = False
        if not is_chefe:
            return Response({"error": "Apenas o chefe pode editar itens da venda."}, status=status.HTTP_403_FORBIDDEN)

        item = ItemVenda.objects.filter(venda_id=pk, pk=item_pk).select_related("produto").first()
        if not item:
            return Response(status=status.HTTP_404_NOT_FOUND)

        data = request.data or {}
        if "quantidade" in data:
            try:
                qty = int(data.get("quantidade"))
                if qty <= 0:
                    raise ValueError()
            except Exception:
                return Response({"quantidade": ["Quantidade inválida."]}, status=status.HTTP_400_BAD_REQUEST)
            item.quantidade = qty

        if "preco_unitario" in data:
            try:
                preco_raw = data.get("preco_unitario")
                preco = Decimal(str(preco_raw).replace(",", "."))
                if preco < 0:
                    raise ValueError()
            except Exception:
                return Response({"preco_unitario": ["Preço inválido."]}, status=status.HTTP_400_BAD_REQUEST)
            item.preco_unitario = preco

        item.save()
        _api_log(
            request,
            "Editar",
            "Venda",
            f"Venda #{pk} - item {item_pk} atualizado (qtd={item.quantidade}, preco={item.preco_unitario})",
        )
        venda = Venda.objects.select_related("cliente").prefetch_related("itens__produto").get(pk=pk)
        serializer = VendaSerializer(venda)
        return Response(serializer.data)

    def delete(self, request, pk, item_pk):
        item = ItemVenda.objects.filter(venda_id=pk, pk=item_pk).first()
        if not item:
            return Response(status=status.HTTP_404_NOT_FOUND)
        item.delete()
        _api_log(request, "Editar", "Venda", f"Venda #{pk} - item {item_pk} removido")
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class VendaCopiar(APIView):
    def post(self, request, pk):
        origem = Venda.objects.select_related('cliente').prefetch_related('itens__produto').get(pk=pk)
        nova = Venda.objects.create(cliente=origem.cliente, data_venda=origem.data_venda)
        for item in origem.itens.all():
            cu = item.preco_custo_unitario
            if cu is None and item.produto_id:
                cu = item.produto.preco_custo
            ItemVenda.objects.create(
                venda=nova,
                produto=item.produto,
                quantidade=item.quantidade,
                preco_unitario=item.preco_unitario,
                preco_custo_unitario=cu,
            )
        _api_log(request, "Criar", "Venda", f"Venda #{nova.id} copiada da venda #{pk}")
        serializer = VendaSerializer(nova)
        return Response(serializer.data, status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class UltimoPrecoClienteProduto(APIView):
    """Preço a usar: 1) preço cadastrado do chefe para este cliente+produto, 2) último cobrado, 3) preço do produto."""
    def get(self, request):
        cliente_id = request.GET.get('cliente_id')
        produto_id = request.GET.get('produto_id')
        if not cliente_id or not produto_id:
            return Response({'preco': None})
        # 1) Preço específico cadastrado para este cliente+produto (exceção do chefe)
        preco_cad = PrecoClienteProduto.objects.filter(
            cliente_id=cliente_id, produto_id=produto_id
        ).values('preco').first()
        if preco_cad is not None:
            return Response({'preco': float(preco_cad['preco'])})
        # 2) Preço atual do cadastro do produto (não usa histórico de vendas antigas)
        prod = Produto.objects.filter(pk=produto_id).first()
        if prod and prod.ativo:
            return Response({'preco': float(prod.preco_venda or 0)})
        return Response({'preco': None})


@method_decorator(csrf_exempt, name='dispatch')
class RelatorioLucrosVendas(APIView):
    """Lucro por mercadoria: (preço de venda − custo) × quantidade, agregado no período (data da venda)."""

    def get(self, request):
        if not getattr(request.user, "is_authenticated", False):
            return Response({"error": "Não autenticado."}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            from .views_auth import _is_chefe
            if not _is_chefe(request):
                return Response(
                    {"error": "Apenas o chefe pode ver o relatório de lucros."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        except Exception:
            return Response(
                {"error": "Apenas o chefe pode ver o relatório de lucros."},
                status=status.HTTP_403_FORBIDDEN,
            )

        di = _parse_data_request(request.GET.get('data_inicio') or request.GET.get('de'))
        df = _parse_data_request(request.GET.get('data_fim') or request.GET.get('ate'))
        if not di or not df:
            return Response(
                {'error': 'Informe data_inicio e data_fim (YYYY-MM-DD).'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if di > df:
            return Response(
                {'error': 'data_inicio não pode ser posterior a data_fim.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        cliente_param = (request.GET.get('cliente_id') or '').strip()
        qs = ItemVenda.objects.filter(
            venda__cancelada=False,
            venda__data_venda__date__gte=di,
            venda__data_venda__date__lte=df,
        )
        if cliente_param:
            try:
                qs = qs.filter(venda__cliente_id=int(cliente_param))
            except ValueError:
                return Response({'error': 'cliente_id inválido.'}, status=status.HTTP_400_BAD_REQUEST)

        dec4 = DecimalField(max_digits=14, decimal_places=4)
        zero = Value(Decimal('0'), output_field=dec4)
        custo_u = Coalesce(F('preco_custo_unitario'), F('produto__preco_custo'), zero, output_field=dec4)
        money = DecimalField(max_digits=18, decimal_places=4)
        qs_ann = qs.annotate(
            receita_linha=ExpressionWrapper(F('quantidade') * F('preco_unitario'), output_field=money),
            custo_linha=ExpressionWrapper(F('quantidade') * custo_u, output_field=money),
        )

        tot = qs_ann.aggregate(
            receita_total=Sum('receita_linha'),
            custo_total=Sum('custo_linha'),
        )
        receita_total = tot['receita_total'] or Decimal('0')
        custo_total = tot['custo_total'] or Decimal('0')
        lucro_total = receita_total - custo_total

        por_cliente = []
        for row in (
            qs_ann.values('venda__cliente_id', 'venda__cliente__nome')
            .annotate(receita=Sum('receita_linha'), custo=Sum('custo_linha'))
            .order_by('-receita')
        ):
            rec = row['receita'] or Decimal('0')
            cust = row['custo'] or Decimal('0')
            por_cliente.append({
                'cliente_id': row['venda__cliente_id'],
                'cliente_nome': row['venda__cliente__nome'] or '',
                'receita': _safe_float(rec),
                'custo': _safe_float(cust),
                'lucro': _safe_float(rec - cust),
            })

        por_produto = []
        for row in (
            qs_ann.values('produto_id', 'produto__nome')
            .annotate(qtd_vendida=Sum('quantidade'), receita=Sum('receita_linha'), custo=Sum('custo_linha'))
            .order_by('-receita')
        ):
            rec = row['receita'] or Decimal('0')
            cust = row['custo'] or Decimal('0')
            por_produto.append({
                'produto_id': row['produto_id'],
                'produto_nome': row['produto__nome'] or '',
                'quantidade': int(row['qtd_vendida'] or 0),
                'receita': _safe_float(rec),
                'custo': _safe_float(cust),
                'lucro': _safe_float(rec - cust),
            })

        return Response({
            'data_inicio': di.isoformat(),
            'data_fim': df.isoformat(),
            'receita_total': _safe_float(receita_total),
            'custo_total': _safe_float(custo_total),
            'lucro_total': _safe_float(lucro_total),
            'por_cliente': por_cliente,
            'por_produto': por_produto,
        })


@method_decorator(csrf_exempt, name='dispatch')
class RelatorioComprasPeriodo(APIView):
    """Materiais e produtos comprados no período (data da compra), excl. ordens canceladas."""

    def get(self, request):
        if not getattr(request.user, "is_authenticated", False):
            return Response({"error": "Não autenticado."}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            from .views_auth import _is_chefe
            if not _is_chefe(request):
                return Response(
                    {"error": "Apenas o chefe pode ver este relatório."},
                    status=status.HTTP_403_FORBIDDEN,
                )
        except Exception:
            return Response(
                {"error": "Apenas o chefe pode ver este relatório."},
                status=status.HTTP_403_FORBIDDEN,
            )

        di = _parse_data_request(request.GET.get('data_inicio') or request.GET.get('de'))
        df = _parse_data_request(request.GET.get('data_fim') or request.GET.get('ate'))
        if not di or not df:
            return Response(
                {'error': 'Informe data_inicio e data_fim (YYYY-MM-DD).'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if di > df:
            return Response(
                {'error': 'data_inicio não pode ser posterior a data_fim.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        filtro_ordem_ok = Q(ordem__isnull=True) | Q(ordem__cancelada=False)
        money = DecimalField(max_digits=18, decimal_places=2)
        # total_gasto antes de quantidade: senão F('quantidade') vira Sum(quantidade) e Sum aninha Sum (FieldError no Django 6).
        linha_valor = ExpressionWrapper(F('quantidade') * F('preco_no_dia'), output_field=money)

        base = CompraProduto.objects.filter(
            filtro_ordem_ok,
            data_compra__date__gte=di,
            data_compra__date__lte=df,
        )
        materiais = []
        produtos = []
        for row in (
            base.values('produto_id', 'produto__nome')
            .annotate(total_gasto=Sum(linha_valor), quantidade=Sum('quantidade'))
            .order_by('-quantidade')
        ):
            produtos.append({
                'produto_id': row['produto_id'],
                'nome': row['produto__nome'] or '',
                'quantidade': int(row['quantidade'] or 0),
                'total_gasto': _safe_float(row['total_gasto'] or 0),
            })

        return Response({
            'data_inicio': di.isoformat(),
            'data_fim': df.isoformat(),
            'materiais': materiais,
            'produtos': produtos,
        })


@method_decorator(csrf_exempt, name='dispatch')
class FinancasSnapshot(APIView):
    """Snapshot financeiro na data (cutoff 23:59:59.999999 America/Sao_Paulo)."""

    def get(self, request):
        if not getattr(request.user, 'is_authenticated', False):
            return Response({'error': 'Não autenticado.'}, status=status.HTTP_401_UNAUTHORIZED)

        data_str = (request.GET.get('data') or '').strip()
        dia = _parse_data_request(data_str)
        if not dia:
            return Response(
                {'error': 'Parâmetro data obrigatório (YYYY-MM-DD).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        tz_br = ZoneInfo('America/Sao_Paulo')
        cutoff = datetime(
            dia.year, dia.month, dia.day,
            23, 59, 59, 999999,
            tzinfo=tz_br,
        )
        cutoff_date = dia  # Pagamento.cliente usa DateField
        zero = Decimal('0')
        money = DecimalField(max_digits=18, decimal_places=5)
        linha_item = ExpressionWrapper(F('quantidade') * F('preco_unitario'), output_field=money)
        linha_compra = ExpressionWrapper(F('quantidade') * F('preco_no_dia'), output_field=money)

        # --- Clientes (inclui inativos) ---
        vendas_por_cliente = {
            row['venda__cliente_id']: row['total'] or zero
            for row in (
                ItemVenda.objects.filter(
                    venda__cancelada=False,
                    venda__data_venda__lte=cutoff,
                )
                .values('venda__cliente_id')
                .annotate(total=Sum(linha_item))
            )
        }
        pagos_por_cliente = {
            row['cliente_id']: row['total'] or zero
            for row in (
                Pagamento.objects.filter(data_pagamento__lte=cutoff_date)
                .values('cliente_id')
                .annotate(total=Sum('valor'))
            )
        }
        clientes_out = []
        a_receber = zero
        for c in Cliente.objects.all().order_by('nome').only('id', 'nome', 'ativo'):
            total_vendas = Decimal(vendas_por_cliente.get(c.id, zero) or 0)
            total_pagos = Decimal(pagos_por_cliente.get(c.id, zero) or 0)
            saldo = total_vendas - total_pagos
            a_receber += saldo
            clientes_out.append({
                'id': c.id,
                'nome': c.nome,
                'saldo_devedor': _safe_float(saldo),
                'ativo': bool(c.ativo),
            })

        # --- Fornecedores ---
        filtro_ordem_ok = Q(ordem__isnull=True) | Q(ordem__cancelada=False)
        compras_por_forn = {
            row['fornecedor_id']: row['total'] or zero
            for row in (
                CompraProduto.objects.filter(data_compra__lte=cutoff)
                .filter(filtro_ordem_ok)
                .values('fornecedor_id')
                .annotate(total=Sum(linha_compra))
            )
        }
        pagos_por_forn = {
            row['fornecedor_id']: row['total'] or zero
            for row in (
                PagamentoFornecedor.objects.filter(data_pagamento__lte=cutoff)
                .values('fornecedor_id')
                .annotate(total=Sum('valor'))
            )
        }
        fornecedores_out = []
        a_pagar_fornecedores = zero
        for f in Fornecedor.objects.all().order_by('nome').only('id', 'nome', 'ativo'):
            total_compras = Decimal(compras_por_forn.get(f.id, zero) or 0)
            total_pagos = Decimal(pagos_por_forn.get(f.id, zero) or 0)
            saldo = total_compras - total_pagos
            a_pagar_fornecedores += saldo
            fornecedores_out.append({
                'id': f.id,
                'nome': f.nome,
                'saldo_devedor': _safe_float(saldo),
                'ativo': bool(f.ativo),
            })

        dividas_gerais = []
        total_dividas = zero
        for d in DividaGeral.objects.all().order_by('nome'):
            val = Decimal(d.valor or 0)
            total_dividas += val
            dividas_gerais.append({'id': d.id, 'nome': d.nome, 'valor': _safe_float(val)})
        a_pagar = a_pagar_fornecedores + total_dividas

        # --- Contas bancárias: saldo_atual - entradas pós-cutoff + saídas pós-cutoff ---
        movs_depois = (
            MovimentoBanco.objects.filter(data__gt=cutoff)
            .values('conta_id', 'tipo')
            .annotate(total=Sum('valor'))
        )
        entradas_depois = {}
        saidas_depois = {}
        for row in movs_depois:
            cid = row['conta_id']
            tot = Decimal(row['total'] or 0)
            if row['tipo'] == MovimentoBanco.ENTRADA:
                entradas_depois[cid] = entradas_depois.get(cid, zero) + tot
            elif row['tipo'] == MovimentoBanco.SAIDA:
                saidas_depois[cid] = saidas_depois.get(cid, zero) + tot

        contas_out = []
        total_saldo_contas = zero
        for conta in ContaBanco.objects.all().order_by('nome').only('id', 'nome', 'saldo_atual'):
            saldo_em = (
                Decimal(conta.saldo_atual or 0)
                - Decimal(entradas_depois.get(conta.id, zero) or 0)
                + Decimal(saidas_depois.get(conta.id, zero) or 0)
            )
            total_saldo_contas += saldo_em
            contas_out.append({
                'id': conta.id,
                'nome': conta.nome,
                'saldo_atual': _safe_float(saldo_em),
            })

        # --- Estoque na data ---
        # Fonte da verdade = estoque_atual (igual à tela ao vivo).
        # Ajustes migrados de AjusteEstoque guardam DELTA em quantidade com prefixo
        # [entrada]/[saida]; a API nova grava quantidade ABSOLUTA (contagem).
        # Para datas passadas: desfazemos do atual só o que for confiável após o cutoff.
        def _obs_eh_delta(obs: str) -> bool:
            low = (obs or '').strip().lower()
            return low.startswith('[entrada]') or low.startswith('[saida]')

        def _estoque_no_cutoff(produto_id: int, atual: int) -> int:
            qtd = int(atual or 0)
            posteriores = list(
                AjusteEstoqueProduto.objects.filter(produto_id=produto_id, data__gt=cutoff)
                .order_by('-data', '-pk')
                .only('id', 'data', 'quantidade', 'observacao')
            )
            for adj in posteriores:
                obs = adj.observacao or ''
                q = int(adj.quantidade or 0)
                low = obs.strip().lower()
                if low.startswith('[entrada]'):
                    qtd -= q
                elif low.startswith('[saida]'):
                    qtd += q
                else:
                    # Absoluto (contagem / quantidade fixa): volta ao absoluto anterior, se houver
                    prev = (
                        AjusteEstoqueProduto.objects.filter(produto_id=produto_id)
                        .filter(Q(data__lt=adj.data) | Q(data=adj.data, pk__lt=adj.pk))
                        .order_by('-data', '-pk')
                        .only('quantidade', 'observacao')
                        .first()
                    )
                    if prev is not None and not _obs_eh_delta(prev.observacao or ''):
                        qtd = int(prev.quantidade or 0)
                    # sem absoluto anterior: não dá para desfazer a contagem com segurança
            return max(0, qtd)

        estoque_produtos = []
        estoque_total = zero
        for p in (
            Produto.objects.filter(ativo=True)
            .select_related('categoria')
            .order_by('nome')
        ):
            qtd = _estoque_no_cutoff(p.id, int(p.estoque_atual or 0))
            preco = Decimal(p.preco_custo or 0)
            total = Decimal(qtd) * preco
            estoque_total += total
            cat = p.categoria
            estoque_produtos.append({
                'id': p.id,
                'nome': p.nome,
                'estoque_atual': qtd,
                'preco_unitario_base': _safe_float(preco),
                'total': _safe_float(total),
                'categoria_id': cat.id if cat else None,
                'categoria_nome': cat.nome if cat else None,
                'eh_insumo': bool(p.eh_insumo),
            })

        saldo_geral = a_receber + total_saldo_contas + estoque_total - a_pagar

        return Response({
            'data': dia.isoformat(),
            'cutoff': cutoff.isoformat(),
            'clientes': clientes_out,
            'fornecedores': fornecedores_out,
            'contas': contas_out,
            'dividas_gerais': dividas_gerais,
            'estoque_produtos': estoque_produtos,
            'estoque_materiais': [],
            'a_receber': _safe_float(a_receber),
            'a_pagar': _safe_float(a_pagar),
            'total_saldo_contas': _safe_float(total_saldo_contas),
            'estoque_total': _safe_float(estoque_total),
            'saldo_geral': _safe_float(saldo_geral),
        })


# --- Compras (ordem com itens, como Venda) ---
@method_decorator(csrf_exempt, name='dispatch')
class CompraListCreate(APIView):
    def get(self, request):
        try:
            tz_br = ZoneInfo('America/Sao_Paulo')
            ordens = list(
                OrdemCompra.objects
                .prefetch_related('itens_produtos__produto')
                .select_related('fornecedor')
            )
            itens_sem_ordem_prod = list(
                CompraProduto.objects.filter(ordem__isnull=True).select_related('fornecedor', 'produto')
            )

            def _ts(dt):
                if not dt:
                    return 0.0
                if timezone.is_naive(dt):
                    dt = timezone.make_aware(dt, tz_br)
                return dt.timestamp()

            merged = []
            for o in ordens:
                dt = o.data_lancamento or o.data_compra
                merged.append((_ts(dt), o.id or 0, 'ordem', o))
            for c in itens_sem_ordem_prod:
                dt = c.data_lancamento or c.data_compra
                merged.append((_ts(dt), c.id or 0, 'prod', c))

            merged.sort(key=lambda x: (x[0], x[1]), reverse=True)

            out = []
            for _, _, kind, obj in merged:
                if kind == 'ordem':
                    out.append(OrdemCompraSerializer(obj).data)
                else:
                    c = obj
                    d_iso = _data_historico_iso(c.data_compra)
                    dl_iso = _lancamento_iso_datetime_br(getattr(c, 'data_lancamento', None) or c.data_compra)
                    out.append({
                        'id': f'item-prod-{c.id}',
                        'fornecedor': c.fornecedor.nome,
                        'fornecedor_id': c.fornecedor_id,
                        'data': d_iso if d_iso else None,
                        'data_lancamento': dl_iso if dl_iso else None,
                        'itens': [ItemCompraProdutoSerializer(c).data],
                        'total': float(c.total_compra),
                    })
            return Response(out)
        except Exception as e:
            # Migração 0018 (OrdemCompra/ordem) não aplicada ou outro erro de BD
            from django.db.utils import OperationalError
            if isinstance(e, OperationalError):
                return Response([])
            raise

    def post(self, request):
        fornecedor_id = request.data.get('fornecedor_id')
        itens = request.data.get('itens', [])
        if not fornecedor_id:
            return Response({'fornecedor_id': ['Este campo é obrigatório.']}, status=status.HTTP_400_BAD_REQUEST)
        if not itens or not isinstance(itens, list):
            return Response({'itens': ['Envie pelo menos um item.']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            fornecedor = Fornecedor.objects.get(pk=fornecedor_id)
        except Fornecedor.DoesNotExist:
            return Response({'fornecedor_id': ['Fornecedor inválido.']}, status=status.HTTP_400_BAD_REQUEST)
        if not fornecedor.ativo:
            return Response(
                {'fornecedor_id': ['Fornecedor inativo no cadastro; reative ou escolha outro.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data_raw = request.data.get('data') or request.data.get('data_compra')
        data_enviada = _parse_data_request(data_raw)
        if data_enviada:
            tz_br = ZoneInfo('America/Sao_Paulo')
            data_hora_compra = datetime.combine(
                data_enviada, datetime.min.time().replace(hour=12, minute=0, second=0, microsecond=0), tzinfo=tz_br
            )
        else:
            _, data_hora_compra = _data_hora_negocio()
        numero_venda = _normalizar_numero_venda_fornecedor(request.data.get('numero_venda_fornecedor'))
        dup_err = _validar_numero_venda_fornecedor_unico(fornecedor, numero_venda)
        if dup_err:
            return dup_err
        ordem = OrdemCompra.objects.create(
            fornecedor=fornecedor,
            data_compra=data_hora_compra,
            numero_venda_fornecedor=numero_venda,
        )
        created = []
        rejeitados = []
        for item in itens:
            produto_id = item.get('produto') if item.get('produto') is not None else item.get('material')
            qtd = item.get('quantidade')
            preco = item.get('preco_no_dia')
            if produto_id is None or qtd is None or preco is None:
                continue
            try:
                q = _int_quantidade_item(qtd)
                p = Decimal(str(preco).replace(',', '.'))
                prod = Produto.objects.get(pk=int(produto_id))
            except (Produto.DoesNotExist, ValueError, TypeError):
                continue
            if q <= 0 or p < 0:
                continue
            if not _produto_elegivel_compra(prod, fornecedor.id):
                rejeitados.append(int(produto_id))
                continue
            c = CompraProduto.objects.create(
                ordem=ordem,
                fornecedor=fornecedor,
                produto=prod,
                quantidade=q,
                preco_no_dia=p,
                data_compra=data_hora_compra,
            )
            created.append(c)
        if not created:
            ordem.delete()
            if rejeitados:
                return Response(
                    {
                        'itens': [
                            'Nenhum item válido. Produto deve estar ativo, não fabricado e com o mesmo fornecedor da ordem.',
                        ],
                        'rejeitados': rejeitados,
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response({'itens': ['Nenhum item válido.']}, status=status.HTTP_400_BAD_REQUEST)
        _api_log(request, "Criar", "Compra", f"Ordem #{ordem.id} - {len(created)} itens - Fornecedor {fornecedor.nome} (ID {fornecedor.id})")
        return Response(OrdemCompraSerializer(ordem).data, status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class CompraDetail(APIView):
    def get(self, request, pk):
        try:
            if isinstance(pk, str) and pk.startswith('item-'):
                pk = pk.replace('item-', '')
                pk = pk.replace('mat-', '').replace('prod-', '')
            pk_int = int(pk)
        except (ValueError, TypeError):
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        try:
            ordem = OrdemCompra.objects.prefetch_related('itens_produtos__produto').select_related('fornecedor').filter(pk=pk_int).first()
            if ordem:
                return Response(OrdemCompraSerializer(ordem).data)
            itemp = CompraProduto.objects.select_related('fornecedor', 'produto').filter(pk=pk_int).first()
            if itemp:
                if itemp.ordem_id:
                    return Response(OrdemCompraSerializer(itemp.ordem).data)
                d_iso = _data_historico_iso(itemp.data_compra)
                dl_iso = _data_historico_iso(getattr(itemp, 'data_lancamento', None) or itemp.data_compra)
                return Response({
                    'id': f'item-prod-{itemp.id}',
                    'fornecedor': itemp.fornecedor.nome,
                    'fornecedor_id': itemp.fornecedor_id,
                    'data': d_iso if d_iso else None,
                    'data_lancamento': dl_iso if dl_iso else None,
                    'itens': [ItemCompraProdutoSerializer(itemp).data],
                    'total': float(itemp.total_compra),
                })
        except Exception as e:
            from django.db.utils import OperationalError
            if isinstance(e, OperationalError):
                return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
            raise
        return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)

    def patch(self, request, pk):
        """Altera a data da compra da ordem (e dos itens); não altera data_lancamento."""
        try:
            pk_int = int(pk)
        except (ValueError, TypeError):
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        ordem = OrdemCompra.objects.filter(pk=pk_int).first()
        if not ordem:
            return Response(
                {'detail': 'Só é possível alterar a data em conjunto para uma ordem (id numérico).'},
                status=status.HTTP_404_NOT_FOUND,
            )
        if ordem.cancelada:
            return Response({'detail': 'Ordem cancelada.'}, status=status.HTTP_400_BAD_REQUEST)
        data = request.data or {}
        data_raw = data.get('data') or data.get('data_compra')
        alterar_data = bool(data_raw)
        alterar_numero = 'numero_venda_fornecedor' in data
        if not alterar_data and not alterar_numero:
            return Response(
                {'detail': 'Informe data (ou data_compra) e/ou numero_venda_fornecedor.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        update_fields = ['ultima_alteracao_observacao', 'ultima_alteracao_em']
        log_partes = []
        if alterar_data:
            data_enviada = _parse_data_request(str(data_raw).strip())
            if not data_enviada:
                return Response(
                    {'data': ['Data inválida. Use YYYY-MM-DD.']},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            tz_br = ZoneInfo('America/Sao_Paulo')
            data_hora = datetime.combine(
                data_enviada,
                datetime.min.time().replace(hour=12, minute=0, second=0, microsecond=0),
                tzinfo=tz_br,
            )
            data_antiga = ordem.data_compra.date().isoformat() if ordem.data_compra else ''
            ordem.data_compra = data_hora
            update_fields.append('data_compra')
            log_partes.append(f'data da compra {data_antiga} → {data_enviada.isoformat()}')
            ordem.itens_produtos.update(data_compra=data_hora)
        if alterar_numero:
            numero_venda = _normalizar_numero_venda_fornecedor(data.get('numero_venda_fornecedor'))
            dup_err = _validar_numero_venda_fornecedor_unico(
                ordem.fornecedor, numero_venda, exclude_ordem_id=pk_int,
            )
            if dup_err:
                return dup_err
            antigo = ordem.numero_venda_fornecedor or ''
            ordem.numero_venda_fornecedor = numero_venda
            update_fields.append('numero_venda_fornecedor')
            log_partes.append(f'nº venda fornecedor "{antigo}" → "{numero_venda}"')
        resumo_alteracao = '; '.join(log_partes) if log_partes else 'alteração na ordem'
        ordem.ultima_alteracao_observacao = resumo_alteracao[:2000]
        ordem.ultima_alteracao_em = timezone.now()
        ordem.save(update_fields=list(dict.fromkeys(update_fields)))
        _api_log(
            request,
            "Editar",
            "Compra",
            f"Ordem #{pk_int} - {resumo_alteracao}",
        )
        ordem = OrdemCompra.objects.prefetch_related(
            'itens_produtos__produto'
        ).select_related('fornecedor').get(pk=pk_int)
        return Response(OrdemCompraSerializer(ordem).data)

    def post(self, request, pk):
        """Adiciona um item (produto/insumo) numa ordem existente."""
        try:
            pk_int = int(pk)
        except (ValueError, TypeError):
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        ordem = OrdemCompra.objects.select_related('fornecedor').filter(pk=pk_int).first()
        if not ordem:
            return Response({'detail': 'Só é possível adicionar itens a uma ordem (id numérico).'}, status=status.HTTP_404_NOT_FOUND)
        if ordem.cancelada:
            return Response({'detail': 'Ordem cancelada.'}, status=status.HTTP_400_BAD_REQUEST)
        data = request.data if isinstance(request.data, dict) else {}
        qtd = data.get('quantidade')
        preco = data.get('preco_no_dia')
        if qtd is None or preco is None:
            return Response({'detail': 'Informe quantidade e preco_no_dia.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            q = _int_quantidade_item(qtd)
            p = Decimal(str(preco).replace(',', '.'))
        except (ValueError, TypeError):
            return Response({'detail': 'Quantidade ou preço inválido.'}, status=status.HTTP_400_BAD_REQUEST)
        if q <= 0 or p < 0:
            return Response({'detail': 'Quantidade deve ser > 0 e preço >= 0.'}, status=status.HTTP_400_BAD_REQUEST)

        produto_id = data.get('produto') if data.get('produto') is not None else data.get('material')
        if not produto_id:
            return Response({'produto': ['Informe o produto (ou material legado).']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            prod = Produto.objects.get(pk=int(produto_id))
        except (Produto.DoesNotExist, ValueError, TypeError):
            return Response({'produto': ['Produto inválido.']}, status=status.HTTP_400_BAD_REQUEST)
        if not _produto_elegivel_compra(prod, ordem.fornecedor_id):
            return Response(
                {'produto': ['Produto não elegível: ativo, não fabricado e com o mesmo fornecedor da ordem.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        item = CompraProduto.objects.create(
            ordem=ordem,
            fornecedor=ordem.fornecedor,
            produto=prod,
            quantidade=q,
            preco_no_dia=p,
            data_compra=ordem.data_compra,
        )
        resumo = f"item produto adicionado (linha #{item.id}, produto {prod.id}, qtd {q}, preço {float(p)})"
        _api_log(
            request,
            "Editar",
            "Compra",
            f"Ordem #{pk_int} - {resumo}",
        )
        _set_ultima_alteracao_ordem(pk_int, resumo)

        ordem = OrdemCompra.objects.prefetch_related('itens_produtos__produto').select_related('fornecedor').get(pk=pk_int)
        return Response(OrdemCompraSerializer(ordem).data, status=status.HTTP_200_OK)

    def put(self, request, pk):
        if isinstance(pk, str) and pk.startswith('item-'):
            pk = pk.replace('item-', '')
            pk = pk.replace('mat-', '').replace('prod-', '')
        tipo_hint = request.data.get('tipo') if isinstance(request.data, dict) else None
        obj, kind = _resolve_compra_linha_por_pk(pk, tipo_hint)
        if obj is None:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        if obj.ordem_id and obj.ordem.cancelada:
            return Response({'detail': 'Ordem cancelada.'}, status=status.HTTP_400_BAD_REQUEST)
        old_q = obj.quantidade
        old_p = float(obj.preco_no_dia or 0)
        old_prod = getattr(obj, 'produto_id', None)
        old_forn = getattr(obj, 'fornecedor_id', None)
        if request.data.get('quantidade') is not None:
            try:
                obj.quantidade = _int_quantidade_item(request.data.get('quantidade'))
            except (ValueError, TypeError):
                pass
        if request.data.get('preco_no_dia') is not None:
            try:
                obj.preco_no_dia = Decimal(str(request.data.get('preco_no_dia')).replace(',', '.'))
            except (ValueError, TypeError):
                pass
        new_pid_raw = request.data.get('produto')
        if new_pid_raw is None:
            new_pid_raw = request.data.get('material')
        if new_pid_raw is not None:
            try:
                new_pid = int(new_pid_raw)
                np = Produto.objects.filter(pk=new_pid).first()
                if not np:
                    return Response({'produto': ['Produto não encontrado.']}, status=status.HTTP_400_BAD_REQUEST)
                forn_check = obj.ordem.fornecedor_id if obj.ordem_id else obj.fornecedor_id
                if not _produto_elegivel_compra(np, forn_check):
                    return Response(
                        {'produto': ['Produto não elegível para esta compra (fornecedor/ativo/fabricado).']},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                obj.produto_id = new_pid
            except (ValueError, TypeError):
                pass
        if request.data.get('fornecedor') is not None:
            try:
                obj.fornecedor_id = int(request.data.get('fornecedor'))
            except (ValueError, TypeError):
                pass
        obj.save()
        mud = []
        if request.data.get('quantidade') is not None and old_q != obj.quantidade:
            mud.append(f"qtd {old_q}→{obj.quantidade}")
        if request.data.get('preco_no_dia') is not None and old_p != float(obj.preco_no_dia or 0):
            mud.append(f"preço {old_p}→{float(obj.preco_no_dia or 0)}")
        if new_pid_raw is not None and old_prod != obj.produto_id:
            mud.append(f"produto {old_prod}→{obj.produto_id}")
        if request.data.get('fornecedor') is not None and old_forn != obj.fornecedor_id:
            mud.append(f"fornecedor_linha {old_forn}→{obj.fornecedor_id}")
        det = ', '.join(mud) if mud else 'sem mudança de campos reconhecida'
        _api_log(
            request,
            "Editar",
            "Compra",
            f"{'Ordem #' + str(obj.ordem_id) if obj.ordem_id else 'Compra avulsa'} linha #{pk} ({kind}): {det}",
        )
        _set_ultima_alteracao_ordem(obj.ordem_id, det)
        return Response(ItemCompraProdutoSerializer(obj).data)

    def delete(self, request, pk):
        if isinstance(pk, str) and pk.startswith('item-'):
            pk = pk.replace('item-', '')
            pk = pk.replace('mat-', '').replace('prod-', '')
        try:
            pk_int = int(pk)
        except (ValueError, TypeError):
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        ordem = OrdemCompra.objects.filter(pk=pk_int).first()
        if ordem:
            if ordem.cancelada:
                return Response(status=status.HTTP_204_NO_CONTENT)
            _, observacao, err = _exigir_senha_e_observacao_compra(request)
            if err:
                return err
            motivo, merr = _exigir_motivo_exclusao(request)
            if merr:
                return merr
            OrdemCompra.objects.filter(pk=pk_int).update(
                cancelada=True,
                ultima_alteracao_observacao=observacao[:2000],
                ultima_alteracao_em=timezone.now(),
            )
            _api_log(
                request,
                "Cancelar",
                "Compra",
                f"Ordem #{pk} cancelada (permanece no histórico). Motivo: {motivo}. Obs.: {observacao}",
            )
            return Response(status=status.HTTP_204_NO_CONTENT)
        tipo_hint = request.data.get('tipo') if isinstance(request.data, dict) else None
        obj, kind = _resolve_compra_linha_por_pk(pk_int, tipo_hint)
        if obj is None:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        if obj.ordem_id and obj.ordem.cancelada:
            return Response({'detail': 'Ordem cancelada.'}, status=status.HTTP_400_BAD_REQUEST)
        _, observacao, err = _exigir_senha_e_observacao_compra(request)
        if err:
            return err
        motivo, merr = _exigir_motivo_exclusao(request)
        if merr:
            return merr
        ordem = obj.ordem
        if ordem:
            _set_ultima_alteracao_ordem(ordem.pk, observacao)
        obj.delete()
        if ordem and (not ordem.itens_produtos.exists()):
            ordem.delete()
        _api_log(request, "Excluir", "Compra", f"Compra produto #{pk} excluída. Motivo: {motivo}. Obs.: {observacao}")
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class CompraCopiar(APIView):
    def post(self, request, pk):
        if isinstance(pk, str) and pk.startswith('item-'):
            pk = pk.replace('item-', '')
            pk = pk.replace('mat-', '').replace('prod-', '')
        try:
            pk_int = int(pk)
        except (ValueError, TypeError):
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        ordem = OrdemCompra.objects.prefetch_related('itens_produtos__produto').select_related('fornecedor').filter(pk=pk_int).first()
        if ordem:
            if ordem.cancelada:
                return Response({'detail': 'Não é possível copiar uma ordem cancelada.'}, status=status.HTTP_400_BAD_REQUEST)
            nova_ordem = OrdemCompra.objects.create(
                fornecedor=ordem.fornecedor,
                data_compra=ordem.data_compra,
            )
            for item in ordem.itens_produtos.all():
                CompraProduto.objects.create(
                    ordem=nova_ordem,
                    fornecedor=ordem.fornecedor,
                    produto=item.produto,
                    quantidade=item.quantidade,
                    preco_no_dia=item.preco_no_dia,
                    data_compra=ordem.data_compra,
                )
            _api_log(request, "Criar", "Compra", f"Ordem #{nova_ordem.id} copiada da ordem #{pk}")
            return Response(OrdemCompraSerializer(nova_ordem).data, status=status.HTTP_201_CREATED)
        itemp = CompraProduto.objects.select_related('fornecedor', 'produto').filter(pk=pk_int).first()
        if itemp:
            nova = CompraProduto.objects.create(
                fornecedor=itemp.fornecedor,
                produto=itemp.produto,
                quantidade=itemp.quantidade,
                preco_no_dia=itemp.preco_no_dia,
            )
            _api_log(request, "Criar", "Compra", f"Compra produto #{nova.id} copiada da compra #{pk}")
            return Response(ItemCompraProdutoSerializer(nova).data, status=status.HTTP_201_CREATED)
        return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)


# --- Transações ---
@method_decorator(csrf_exempt, name='dispatch')
class TransacaoListCreate(APIView):
    def get(self, request):
        from django.db import connection
        out = []
        tbl_pag = Pagamento._meta.db_table
        tbl_pf = PagamentoFornecedor._meta.db_table
        tbl_cli = Cliente._meta.db_table
        tbl_forn = Fornecedor._meta.db_table
        with connection.cursor() as cursor:
            cursor.execute(
                f"SELECT p.id, p.data_pagamento, CAST(p.valor AS REAL), p.cliente_id FROM {tbl_pag} p ORDER BY p.data_pagamento DESC LIMIT 200"
            )
            rows_pag = cursor.fetchall()
            cursor.execute(
                f"SELECT pf.id, pf.data_pagamento, CAST(pf.valor AS REAL), pf.fornecedor_id FROM {tbl_pf} pf ORDER BY pf.data_pagamento DESC LIMIT 200"
            )
            rows_pf = cursor.fetchall()
        cliente_ids = list({r[3] for r in rows_pag if r[3]})
        fornecedor_ids = list({r[3] for r in rows_pf if r[3]})
        nomes_cliente = dict(Cliente.objects.filter(id__in=cliente_ids).values_list('id', 'nome')) if cliente_ids else {}
        nomes_forn = dict(Fornecedor.objects.filter(id__in=fornecedor_ids).values_list('id', 'nome')) if fornecedor_ids else {}
        for r in rows_pag:
            id_, dt, val, cliente_id = r[0], r[1], r[2], r[3]
            date_str = dt.isoformat() if hasattr(dt, 'isoformat') else str(dt)[:10]
            if hasattr(dt, 'date'):
                date_str = dt.date().isoformat() if dt else ''
            nome = nomes_cliente.get(cliente_id, '')
            out.append({
                'id': f'pag-{id_}',
                'description': f'Recebido de {nome}',
                'amount': _safe_float(val),
                'type': 'income',
                'date': date_str,
                'category': 'Vendas',
                'createdAt': date_str,
            })
        for r in rows_pf:
            id_, dt, val, forn_id = r[0], r[1], r[2], r[3]
            date_str = str(dt)[:10] if dt else ''
            if hasattr(dt, 'date'):
                date_str = dt.date().isoformat() if dt else ''
            nome = nomes_forn.get(forn_id, '')
            out.append({
                'id': f'pf-{id_}',
                'description': f'Pagamento a {nome}',
                'amount': _safe_float(val),
                'type': 'expense',
                'date': date_str,
                'category': 'Compras',
                'createdAt': date_str,
            })
        for m in MovimentoCaixa.objects.filter(tipo='saida').order_by('-data')[:200]:
            dt = m.data
            date_str = dt.date().isoformat() if hasattr(dt, 'date') else str(dt)[:10]
            out.append({
                'id': f'mov-{m.id}',
                'description': m.descricao,
                'amount': float(m.valor),
                'type': 'expense',
                'date': date_str,
                'category': 'Outros',
                'createdAt': date_str,
            })
        for m in MovimentoCaixa.objects.filter(tipo='entrada').order_by('-data')[:200]:
            dt = m.data
            date_str = dt.date().isoformat() if hasattr(dt, 'date') else str(dt)[:10]
            out.append({
                'id': f'mov-e-{m.id}',
                'description': m.descricao,
                'amount': float(m.valor),
                'type': 'income',
                'date': date_str,
                'category': 'Outros',
                'createdAt': date_str,
            })
        for m in MovimentoBanco.objects.select_related('conta').order_by('-data')[:200]:
            # Movimentos bancários automáticos já estão representados nas transações de Pagamento/PagamentoFornecedor.
            # Evita duplicar despesas/receitas no frontend (ex.: pagamento a fornecedor com conta_id cria MovimentoBanco).
            desc = (m.descricao or '')
            desc_low = desc.lower()
            if (
                ('pagamento fornecedor id' in desc_low)
                or ('recebimento cliente id' in desc_low)
            ):
                continue
            dt = m.data
            date_str = dt.date().isoformat() if hasattr(dt, 'date') else str(dt)[:10]
            out.append({
                'id': f'mb-{m.id}',
                'description': desc,
                'amount': float(m.valor),
                'type': 'income' if m.tipo == 'entrada' else 'expense',
                'date': date_str,
                'category': m.conta.nome if m.conta_id else 'Conta bancária',
                'createdAt': date_str,
            })
        out.sort(key=lambda x: x['date'], reverse=True)
        return Response(out[:200])

    def post(self, request):
        data = request.data
        desc = data.get('description', '')
        amount = data.get('amount', 0)
        typ = data.get('type', 'expense')
        category = data.get('category', 'Outros')
        date_str = data.get('date') or timezone.now().date().isoformat()
        conta_id = data.get('conta_id')
        if conta_id:
            try:
                conta = ContaBanco.objects.get(pk=conta_id)
                tipo = 'entrada' if typ == 'income' else 'saida'
                v = Decimal(str(amount).replace(',', '.'))
                if v <= 0:
                    return Response({'amount': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
                MovimentoBanco.objects.create(conta=conta, tipo=tipo, descricao=desc or 'Transação', valor=v)
                if tipo == 'entrada':
                    conta.saldo_atual += v
                else:
                    conta.saldo_atual -= v
                conta.save()
                _api_log(request, tipo.capitalize() + " banco", "MovimentoBanco", f"{conta.nome} - {desc or 'Transação'} R$ {float(v)}")
                return Response({**data, 'id': f'mb-new'}, status=status.HTTP_201_CREATED)
            except ContaBanco.DoesNotExist:
                return Response({'conta_id': ['Conta não encontrada']}, status=status.HTTP_400_BAD_REQUEST)
        if typ == 'income':
            MovimentoCaixa.objects.create(tipo='entrada', descricao=desc, valor=Decimal(str(amount)))
            _api_log(request, "Entrada", "MovimentoCaixa", f"{desc} - R$ {amount}")
        else:
            MovimentoCaixa.objects.create(tipo='saida', descricao=desc, valor=Decimal(str(amount)))
            _api_log(request, "Saída", "MovimentoCaixa", f"{desc} - R$ {amount}")
        return Response(data, status=status.HTTP_201_CREATED)


# --- Logs ---
@method_decorator(csrf_exempt, name='dispatch')
class LogList(APIView):
    def get(self, request):
        from .models import PerfilUsuario
        logs = LogSistema.objects.select_related('usuario').all().order_by('-data')[:500]
        out = []
        for l in logs:
            usuario_nome = None
            if l.usuario:
                try:
                    usuario_nome = l.usuario.perfil_financeiro.nome_exibicao or l.usuario.get_full_name() or l.usuario.username
                except PerfilUsuario.DoesNotExist:
                    usuario_nome = l.usuario.get_full_name() or l.usuario.username
                if not usuario_nome:
                    usuario_nome = l.usuario.username
            out.append({
                'id': l.id,
                'data': l.data.isoformat() if l.data else '',
                'acao': l.acao,
                'tabela': l.tabela,
                'detalhes': l.detalhes,
                'usuario': usuario_nome or (l.usuario.username if l.usuario else None),
            })
        return Response(out)


# --- Registro de impressões (ordens / fechamentos) ---
@method_decorator(csrf_exempt, name='dispatch')
class ImpressaoListCreate(APIView):
    def get(self, request):
        if not getattr(request.user, 'is_authenticated', False):
            return Response({'error': 'Não autenticado.'}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            from .views_auth import _is_chefe
            if not _is_chefe(request):
                return Response({'error': 'Apenas o chefe pode listar impressões.'}, status=status.HTTP_403_FORBIDDEN)
        except Exception:
            return Response({'error': 'Apenas o chefe pode listar impressões.'}, status=status.HTTP_403_FORBIDDEN)
        try:
            limit = min(int(request.GET.get('limit', 200)), 500)
        except (TypeError, ValueError):
            limit = 200
        qs = RegistroImpressao.objects.select_related('usuario').order_by('-criado_em')[:limit]
        return Response(RegistroImpressaoListSerializer(qs, many=True).data)

    def post(self, request):
        if not getattr(request.user, 'is_authenticated', False):
            return Response({'error': 'Não autenticado.'}, status=status.HTTP_401_UNAUTHORIZED)
        body = request.data or {}
        tipo = (body.get('tipo') or '').strip()
        titulo = (body.get('titulo') or '').strip()[:255]
        html = body.get('html')
        valid_tipos = {c[0] for c in RegistroImpressao.Tipo.choices}
        if tipo not in valid_tipos:
            return Response({'tipo': ['Tipo inválido.']}, status=status.HTTP_400_BAD_REQUEST)
        if html is None or not str(html).strip():
            return Response({'html': ['Conteúdo HTML obrigatório.']}, status=status.HTTP_400_BAD_REQUEST)
        meta = body.get('meta') if isinstance(body.get('meta'), dict) else {}
        reg = RegistroImpressao.objects.create(
            tipo=tipo,
            titulo=titulo,
            html=str(html),
            meta=meta,
            usuario=request.user if request.user.is_authenticated else None,
        )
        _api_log(request, "Registrar impressão", "RegistroImpressao", f"{tipo} — {titulo or reg.id}")
        return Response(RegistroImpressaoDetailSerializer(reg).data, status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class ImpressaoDetail(APIView):
    def get(self, request, pk):
        if not getattr(request.user, 'is_authenticated', False):
            return Response({'error': 'Não autenticado.'}, status=status.HTTP_401_UNAUTHORIZED)
        try:
            from .views_auth import _is_chefe
            if not _is_chefe(request):
                return Response({'error': 'Apenas o chefe pode ver impressões.'}, status=status.HTTP_403_FORBIDDEN)
        except Exception:
            return Response({'error': 'Apenas o chefe pode ver impressões.'}, status=status.HTTP_403_FORBIDDEN)
        reg = RegistroImpressao.objects.select_related('usuario').filter(pk=pk).first()
        if not reg:
            return Response(status=status.HTTP_404_NOT_FOUND)
        return Response(RegistroImpressaoDetailSerializer(reg).data)


# --- Dívidas gerais ---
@method_decorator(csrf_exempt, name='dispatch')
class DividaGeralListCreate(APIView):
    def get(self, request):
        qs = DividaGeral.objects.all().order_by('nome')
        out = [{'id': d.id, 'nome': d.nome, 'valor': float(d.valor)} for d in qs]
        return Response(out)

    def post(self, request):
        nome = request.data.get('nome', '').strip()
        valor = request.data.get('valor', 0)
        if not nome:
            return Response({'nome': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            v = Decimal(str(valor).replace(',', '.'))
            d = DividaGeral.objects.create(nome=nome, valor=v)
            _api_log(request, "Criar", "DividaGeral", f"{d.nome} - R$ {float(d.valor)}")
            return Response({'id': d.id, 'nome': d.nome, 'valor': float(d.valor)}, status=status.HTTP_201_CREATED)
        except (ValueError, TypeError):
            return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class DividaGeralDetail(APIView):
    def get_object(self, pk):
        return DividaGeral.objects.get(pk=pk)

    def put(self, request, pk):
        obj = self.get_object(pk)
        nome = request.data.get('nome')
        valor = request.data.get('valor')
        if nome is not None:
            obj.nome = nome.strip()
        if valor is not None:
            try:
                obj.valor = Decimal(str(valor).replace(',', '.'))
            except (ValueError, TypeError):
                pass
        obj.save()
        _api_log(request, "Editar", "DividaGeral", f"{obj.nome} - R$ {float(obj.valor)}")
        return Response({'id': obj.id, 'nome': obj.nome, 'valor': float(obj.valor)})

    def delete(self, request, pk):
        obj = self.get_object(pk)
        nome = obj.nome
        obj.delete()
        _api_log(request, "Excluir", "DividaGeral", nome)
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- Outros a receber ---
@method_decorator(csrf_exempt, name='dispatch')
class OutrosAReceberListCreate(APIView):
    def get(self, request):
        qs = OutrosAReceber.objects.all().order_by('-data_prevista', '-id')
        out = [{'id': o.id, 'descricao': o.descricao, 'valor': float(o.valor), 'data_prevista': o.data_prevista.isoformat() if o.data_prevista else None} for o in qs]
        return Response(out)

    def post(self, request):
        descricao = request.data.get('descricao', '').strip()
        valor = request.data.get('valor', 0)
        data_prevista = request.data.get('data_prevista')
        if not descricao:
            return Response({'descricao': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            v = Decimal(str(valor).replace(',', '.'))
            from datetime import datetime
            dp = datetime.strptime(data_prevista[:10], '%Y-%m-%d').date() if data_prevista else None
            o = OutrosAReceber.objects.create(descricao=descricao, valor=v, data_prevista=dp)
            _api_log(request, "Criar", "OutrosAReceber", f"{o.descricao} - R$ {float(o.valor)}")
            return Response({'id': o.id, 'descricao': o.descricao, 'valor': float(o.valor), 'data_prevista': o.data_prevista.isoformat() if o.data_prevista else None}, status=status.HTTP_201_CREATED)
        except (ValueError, TypeError):
            return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class OutrosAReceberDetail(APIView):
    def get_object(self, pk):
        return OutrosAReceber.objects.get(pk=pk)

    def put(self, request, pk):
        obj = self.get_object(pk)
        if request.data.get('descricao') is not None:
            obj.descricao = request.data.get('descricao', '').strip()
        if request.data.get('valor') is not None:
            try:
                obj.valor = Decimal(str(request.data.get('valor')).replace(',', '.'))
            except (ValueError, TypeError):
                pass
        if request.data.get('data_prevista') is not None:
            from datetime import datetime
            dp = request.data.get('data_prevista')
            obj.data_prevista = datetime.strptime(dp[:10], '%Y-%m-%d').date() if dp else None
        obj.save()
        _api_log(request, "Editar", "OutrosAReceber", obj.descricao)
        return Response({'id': obj.id, 'descricao': obj.descricao, 'valor': float(obj.valor), 'data_prevista': obj.data_prevista.isoformat() if obj.data_prevista else None})

    def delete(self, request, pk):
        obj = self.get_object(pk)
        desc = obj.descricao
        obj.delete()
        _api_log(request, "Excluir", "OutrosAReceber", desc)
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- Saídas (MovimentoCaixa tipo saida) ---
@method_decorator(csrf_exempt, name='dispatch')
class SaidasListCreate(APIView):
    def get(self, request):
        qs = MovimentoCaixa.objects.filter(tipo='saida').order_by('-data')[:100]
        out = [{'id': m.id, 'data': m.data.isoformat() if m.data else '', 'descricao': m.descricao, 'valor': float(m.valor)} for m in qs]
        return Response(out)

    def post(self, request):
        descricao = request.data.get('descricao', '').strip()
        valor = request.data.get('valor')
        if not descricao or valor is None:
            return Response({'error': 'descricao e valor obrigatórios'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            v = Decimal(str(valor).replace(',', '.'))
            if v <= 0:
                return Response({'valor': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
            m = MovimentoCaixa.objects.create(tipo='saida', descricao=descricao, valor=v)
            _api_log(request, "Saída", "MovimentoCaixa", f"{descricao} - R$ {float(v)}")
            return Response({'id': m.id, 'descricao': m.descricao, 'valor': float(m.valor)}, status=status.HTTP_201_CREATED)
        except (ValueError, TypeError):
            return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


# --- Estoque (produtos; materiais = insumos espelhados para transição) ---
@method_decorator(csrf_exempt, name='dispatch')
class EstoqueList(APIView):
    def get(self, request):
        from django.utils import timezone
        hoje = timezone.now().date()
        ids_alterados_hoje = set(
            AjusteEstoqueProduto.objects.filter(data__date=hoje).values_list('produto_id', flat=True)
        )
        produtos_qs = Produto.objects.select_related('categoria').filter(ativo=True).order_by('nome')
        out_produtos = []
        out_materiais = []
        for p in produtos_qs:
            cat = p.categoria
            preco = float(p.preco_custo or 0)
            qtd = p.estoque_atual or 0
            entry = {
                'id': p.id,
                'nome': p.nome,
                'estoque_atual': qtd,
                'preco_unitario_base': preco,
                'total': float(qtd * preco),
                'categoria_id': cat.id if cat else None,
                'categoria_nome': cat.nome if cat else None,
                'alterado_hoje': p.id in ids_alterados_hoje,
                'eh_insumo': False,
            }
            out_produtos.append(entry)
        return Response({'materiais': out_materiais, 'produtos': out_produtos})


@method_decorator(csrf_exempt, name='dispatch')
class EstoqueUltimaAtualizacao(APIView):
    """Retorna a última atualização de estoque (produto)."""
    def get(self, request):
        last_prod = (
            AjusteEstoqueProduto.objects.select_related('produto')
            .order_by('-data')
            .values('id', 'data', 'quantidade', 'observacao', 'produto__nome')
            .first()
        )

        if not last_prod:
            return Response({'last_update': None})

        return Response({
            'last_update': {
                'kind': 'produto',
                'data': last_prod.get('data').isoformat() if last_prod.get('data') else None,
                'item_nome': last_prod.get('produto__nome') or '',
                'detalhe': f"quantidade → {last_prod.get('quantidade')}",
                'observacao': last_prod.get('observacao') or '',
            }
        })


@method_decorator(csrf_exempt, name='dispatch')
class EstoqueAjuste(APIView):
    """
    Ajuste de estoque via produto_id.
    material_id legado é aceito como alias de produto_id, mas após a unificação
    os IDs antigos de Material NÃO coincidem com os novos IDs de Produto — use produto_id.
    """
    def post(self, request):
        produto_id = request.data.get('produto_id')
        if produto_id is None:
            produto_id = request.data.get('material_id')
        tipo = request.data.get('tipo')  # 'entrada' | 'saida'
        quantidade = request.data.get('quantidade')
        quantidade_nova = request.data.get('quantidade_nova')
        observacao = request.data.get('observacao', '')
        if not produto_id:
            return Response(
                {'error': 'produto_id obrigatório (material_id legado é alias, mas IDs antigos de Material estão inválidos)'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            produto = Produto.objects.get(pk=produto_id)
            atual = produto.estoque_atual or 0
            if quantidade_nova is not None:
                nova = int(quantidade_nova)
                if nova < 0:
                    return Response({'quantidade_nova': ['Deve ser >= 0']}, status=status.HTTP_400_BAD_REQUEST)
                produto.estoque_atual = nova
                produto.save(update_fields=['estoque_atual'])
                AjusteEstoqueProduto.objects.create(
                    produto=produto,
                    quantidade=nova,
                    observacao=observacao or 'Ajuste para quantidade fixa',
                )
                _api_log(request, "Ajuste estoque", "AjusteEstoqueProduto", f"{produto.nome} quantidade fixa → {nova}")
                return Response({'success': True}, status=status.HTTP_201_CREATED)
            if tipo not in ('entrada', 'saida') or quantidade is None:
                return Response({'error': 'tipo e quantidade obrigatórios (ou use quantidade_nova)'}, status=status.HTTP_400_BAD_REQUEST)
            qty = int(quantidade)
            if qty <= 0:
                return Response({'quantidade': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
            if tipo == 'saida' and atual < qty:
                return Response({'error': 'Estoque insuficiente'}, status=status.HTTP_400_BAD_REQUEST)
            if tipo == 'entrada':
                nova = atual + qty
                _api_log(request, "Entrada estoque", "AjusteEstoqueProduto", f"{produto.nome} +{qty}")
            else:
                nova = atual - qty
                _api_log(request, "Saída estoque", "AjusteEstoqueProduto", f"{produto.nome} -{qty}")
            produto.estoque_atual = nova
            produto.save(update_fields=['estoque_atual'])
            AjusteEstoqueProduto.objects.create(
                produto=produto,
                quantidade=nova,
                observacao=observacao or f'Ajuste {tipo} {qty}',
            )
            return Response({'success': True}, status=status.HTTP_201_CREATED)
        except Produto.DoesNotExist:
            return Response({'error': 'Produto não encontrado'}, status=status.HTTP_404_NOT_FOUND)
        except (ValueError, TypeError):
            return Response({'quantidade': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class EstoqueAjusteProduto(APIView):
    """Ajuste de estoque de produto (contagem / definir quantidade atual)."""
    def post(self, request):
        produto_id = request.data.get('produto_id')
        quantidade_nova = request.data.get('quantidade_nova')
        observacao = request.data.get('observacao', '')
        if not produto_id:
            return Response({'error': 'produto_id obrigatório'}, status=status.HTTP_400_BAD_REQUEST)
        if quantidade_nova is None:
            return Response({'error': 'quantidade_nova obrigatória'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            produto = Produto.objects.get(pk=produto_id)
            nova = int(quantidade_nova)
            if nova < 0:
                return Response({'quantidade_nova': ['Deve ser >= 0']}, status=status.HTTP_400_BAD_REQUEST)
            produto.estoque_atual = nova
            produto.save()
            AjusteEstoqueProduto.objects.create(
                produto=produto,
                quantidade=nova,
                observacao=observacao or 'Ajuste para quantidade fixa (produto)',
            )
            _api_log(request, "Ajuste estoque produto", "Produto", f"{produto.nome} quantidade → {nova}")
            return Response({'success': True}, status=status.HTTP_201_CREATED)
        except Produto.DoesNotExist:
            return Response({'error': 'Produto não encontrado'}, status=status.HTTP_404_NOT_FOUND)
        except (ValueError, TypeError):
            return Response({'quantidade_nova': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


# Formas de pagamento permitidas (obrigatório no lançamento)
METODO_PAGAMENTO_CHOICES = {'Pix', 'Dinheiro', 'Cartão crédito', 'Cartão débito', 'Cheque'}

# Fuso do negócio: fallback quando o frontend não envia a data
def _data_hora_negocio():
    tz_br = ZoneInfo('America/Sao_Paulo')
    now_br = datetime.now(tz_br)
    data_hoje = now_br.date()
    hora_meio_dia_br = now_br.replace(hour=12, minute=0, second=0, microsecond=0)
    return data_hoje, hora_meio_dia_br


def _parse_data_request(data_str):
    """Valida e retorna date a partir de YYYY-MM-DD enviado pelo frontend; None se inválido."""
    if not data_str or len(data_str) < 10:
        return None
    try:
        s = str(data_str).strip()[:10]
        y, m, d = int(s[:4]), int(s[5:7]), int(s[8:10])
        return date(y, m, d)
    except (ValueError, TypeError):
        return None


def _data_historico_iso(data_pag):
    """Retorna a data no formato YYYY-MM-DD para exibição no histórico (fuso America/Sao_Paulo para datetime)."""
    if not data_pag:
        return ''
    tz_br = ZoneInfo('America/Sao_Paulo')
    if hasattr(data_pag, 'date') and hasattr(data_pag, 'hour'):
        # datetime: converter para fuso do negócio para evitar dia errado no frontend
        if timezone.is_naive(data_pag):
            dt_br = data_pag.replace(tzinfo=ZoneInfo('UTC')).astimezone(tz_br)
        else:
            dt_br = data_pag.astimezone(tz_br)
        return dt_br.date().isoformat()
    if hasattr(data_pag, 'isoformat'):
        return data_pag.isoformat()[:10]
    return str(data_pag).strip()[:10]

# --- Caixa (registrar pagamento cliente / fornecedor; opcional conta_id para atualizar saldo) ---
@method_decorator(csrf_exempt, name='dispatch')
class CaixaPagamento(APIView):
    def post(self, request):
        tipo = request.data.get('tipo')  # 'cliente' | 'fornecedor'
        valor = request.data.get('valor')
        metodo = request.data.get('metodo')
        observacao = (request.data.get('observacao') or '').strip()[:255]
        cliente_id = request.data.get('cliente_id')
        fornecedor_id = request.data.get('fornecedor_id')
        conta_id = request.data.get('conta_id')
        data_raw = request.data.get('data')
        data_enviada = _parse_data_request(data_raw)
        # #region agent log
        try:
            _log_path = os.path.join(os.path.dirname(__file__), '..', '..', 'debug-46f6aa.log')
            _payload = {'location': 'views_api.CaixaPagamento.post', 'message': 'data request', 'data': {'data_raw': data_raw, 'data_enviada': str(data_enviada) if data_enviada else None, 'request_keys': list(request.data.keys()) if hasattr(request.data, 'keys') else []}, 'timestamp': int(datetime.now(ZoneInfo('America/Sao_Paulo')).timestamp() * 1000), 'hypothesisId': 'H1'}
            with open(_log_path, 'a', encoding='utf-8') as _f:
                _f.write(json.dumps(_payload) + '\n')
        except Exception:
            pass
        # #endregion
        if not metodo or metodo not in METODO_PAGAMENTO_CHOICES:
            return Response({'error': 'Forma de pagamento obrigatória. Opções: Pix, Dinheiro, Cartão crédito, Cartão débito, Cheque.'}, status=status.HTTP_400_BAD_REQUEST)
        if tipo == 'cliente' and cliente_id and valor is not None:
            try:
                v = Decimal(str(valor).replace(',', '.'))
                conta_obj = ContaBanco.objects.filter(pk=conta_id).first() if conta_id else None
                data_hoje = data_enviada or _data_hora_negocio()[0]
                # #region agent log
                try:
                    _log_path = os.path.join(os.path.dirname(__file__), '..', '..', 'debug-46f6aa.log')
                    _payload = {'location': 'views_api.CaixaPagamento.post(cliente)', 'message': 'data_hoje antes de create', 'data': {'data_hoje': str(data_hoje)}, 'timestamp': int(datetime.now(ZoneInfo('America/Sao_Paulo')).timestamp() * 1000), 'hypothesisId': 'H2'}
                    with open(_log_path, 'a', encoding='utf-8') as _f:
                        _f.write(json.dumps(_payload) + '\n')
                except Exception:
                    pass
                # #endregion
                cliente = Cliente.objects.get(pk=cliente_id)
                pag = Pagamento.objects.create(
                    cliente_id=cliente_id, valor=v, metodo=metodo, observacao=observacao,
                    conta=conta_obj, data_pagamento=data_hoje,
                )
                if conta_id:
                    try:
                        conta = ContaBanco.objects.get(pk=conta_id)
                        MovimentoBanco.objects.create(
                            conta=conta, tipo='entrada',
                            descricao=f'Recebimento cliente ID {cliente_id} pag #{pag.id}', valor=v
                        )
                        conta.saldo_atual += v
                        conta.save()
                    except ContaBanco.DoesNotExist:
                        pass
                _api_log(request, "Pagamento (cliente)", "Caixa", f"Cliente {cliente.nome} (ID {cliente_id}) - R$ {float(v)}")
                return Response({'success': True, 'data_gravada': data_hoje.isoformat()}, status=status.HTTP_201_CREATED)
            except (ValueError, TypeError):
                return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if tipo == 'fornecedor' and fornecedor_id and valor is not None:
            try:
                v = Decimal(str(valor).replace(',', '.'))
                conta_obj = ContaBanco.objects.filter(pk=conta_id).first() if conta_id else None
                data_hoje = data_enviada or _data_hora_negocio()[0]
                # #region agent log
                try:
                    _log_path = os.path.join(os.path.dirname(__file__), '..', '..', 'debug-46f6aa.log')
                    _payload = {'location': 'views_api.CaixaPagamento.post(fornecedor)', 'message': 'data_hoje antes de create', 'data': {'data_hoje': str(data_hoje)}, 'timestamp': int(datetime.now(ZoneInfo('America/Sao_Paulo')).timestamp() * 1000), 'hypothesisId': 'H2'}
                    with open(_log_path, 'a', encoding='utf-8') as _f:
                        _f.write(json.dumps(_payload) + '\n')
                except Exception:
                    pass
                # #endregion
                tz_br = ZoneInfo('America/Sao_Paulo')
                data_hora_gravar = datetime.combine(data_hoje, datetime.min.time().replace(hour=12), tzinfo=tz_br)
                fornecedor = Fornecedor.objects.get(pk=fornecedor_id)
                pag_f = PagamentoFornecedor.objects.create(
                    fornecedor_id=fornecedor_id, valor=v, metodo=metodo, observacao=observacao,
                    conta=conta_obj, data_pagamento=data_hora_gravar,
                )
                if conta_id:
                    try:
                        conta = ContaBanco.objects.get(pk=conta_id)
                        MovimentoBanco.objects.create(
                            conta=conta, tipo='saida',
                            descricao=f'Pagamento fornecedor ID {fornecedor_id} pag #{pag_f.id}', valor=v
                        )
                        conta.saldo_atual -= v
                        conta.save()
                    except ContaBanco.DoesNotExist:
                        pass
                _api_log(request, "Pagamento (fornecedor)", "Caixa", f"Fornecedor {fornecedor.nome} (ID {fornecedor_id}) - R$ {float(v)}")
                return Response({'success': True, 'data_gravada': data_hoje.isoformat()}, status=status.HTTP_201_CREATED)
            except (ValueError, TypeError):
                return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        return Response({'error': 'tipo e ids obrigatórios'}, status=status.HTTP_400_BAD_REQUEST)


def _requer_chefe_pagamento(request):
    if not getattr(getattr(request, "user", None), "is_authenticated", False):
        return Response({"error": "Não autenticado."}, status=status.HTTP_401_UNAUTHORIZED)
    try:
        from .views_auth import _is_chefe
        if not _is_chefe(request):
            return Response({"error": "Apenas o chefe pode alterar ou excluir pagamentos."}, status=status.HTTP_403_FORBIDDEN)
    except Exception:
        return Response({"error": "Apenas o chefe pode alterar ou excluir pagamentos."}, status=status.HTTP_403_FORBIDDEN)
    return None


def _reverse_banco_pagamento_cliente(pag):
    """Desfaz entrada no saldo e remove MovimentoBanco ligado."""
    if not pag.conta_id:
        return
    try:
        conta = ContaBanco.objects.get(pk=pag.conta_id)
    except ContaBanco.DoesNotExist:
        return
    conta.saldo_atual -= pag.valor
    conta.save()
    ref = f'pag #{pag.id}'
    qs = MovimentoBanco.objects.filter(conta_id=pag.conta_id, tipo='entrada', descricao__contains=ref)
    if qs.exists():
        qs.delete()
        return
    leg = MovimentoBanco.objects.filter(
        conta_id=pag.conta_id, tipo='entrada',
        descricao=f'Recebimento cliente ID {pag.cliente_id}',
        valor=pag.valor,
    ).order_by('-id').first()
    if leg:
        leg.delete()


def _apply_banco_pagamento_cliente(pag):
    if not pag.conta_id:
        return
    try:
        conta = ContaBanco.objects.get(pk=pag.conta_id)
    except ContaBanco.DoesNotExist:
        return
    MovimentoBanco.objects.create(
        conta=conta, tipo='entrada',
        descricao=f'Recebimento cliente ID {pag.cliente_id} pag #{pag.id}',
        valor=pag.valor,
    )
    conta.saldo_atual += pag.valor
    conta.save()


def _reverse_banco_pagamento_fornecedor(pag):
    if not pag.conta_id:
        return
    try:
        conta = ContaBanco.objects.get(pk=pag.conta_id)
    except ContaBanco.DoesNotExist:
        return
    conta.saldo_atual += pag.valor
    conta.save()
    ref = f'pag #{pag.id}'
    qs = MovimentoBanco.objects.filter(conta_id=pag.conta_id, tipo='saida', descricao__contains=ref)
    if qs.exists():
        qs.delete()
        return
    leg = MovimentoBanco.objects.filter(
        conta_id=pag.conta_id, tipo='saida',
        descricao=f'Pagamento fornecedor ID {pag.fornecedor_id}',
        valor=pag.valor,
    ).order_by('-id').first()
    if leg:
        leg.delete()


def _apply_banco_pagamento_fornecedor(pag):
    if not pag.conta_id:
        return
    try:
        conta = ContaBanco.objects.get(pk=pag.conta_id)
    except ContaBanco.DoesNotExist:
        return
    MovimentoBanco.objects.create(
        conta=conta, tipo='saida',
        descricao=f'Pagamento fornecedor ID {pag.fornecedor_id} pag #{pag.id}',
        valor=pag.valor,
    )
    conta.saldo_atual -= pag.valor
    conta.save()


@method_decorator(csrf_exempt, name='dispatch')
class PagamentoClienteDetail(APIView):
    """PUT/PATCH/DELETE de pagamento de cliente (ajusta conta bancária se houver)."""

    def put(self, request, pk):
        err = _requer_chefe_pagamento(request)
        if err:
            return err
        try:
            pag = Pagamento.objects.get(pk=pk)
        except Pagamento.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        body = request.data or {}
        novo_valor = None
        if body.get('valor') is not None:
            try:
                novo_valor = Decimal(str(body.get('valor')).replace(',', '.'))
                if novo_valor <= 0:
                    return Response({'valor': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
            except (ValueError, TypeError):
                return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if body.get('metodo'):
            if body.get('metodo') not in METODO_PAGAMENTO_CHOICES:
                return Response({'error': 'Forma de pagamento inválida.'}, status=status.HTTP_400_BAD_REQUEST)
        if body.get('data') is not None and body.get('data') != '':
            if _parse_data_request(body.get('data')) is None:
                return Response({'data': ['Data inválida (use YYYY-MM-DD).']}, status=status.HTTP_400_BAD_REQUEST)
        if 'conta_id' in body and body.get('conta_id') not in (None, '', 'null'):
            try:
                ContaBanco.objects.get(pk=int(body.get('conta_id')))
            except (ValueError, TypeError, ContaBanco.DoesNotExist):
                return Response({'conta_id': ['Conta inválida.']}, status=status.HTTP_400_BAD_REQUEST)

        _reverse_banco_pagamento_cliente(pag)
        if novo_valor is not None:
            pag.valor = novo_valor
        if body.get('metodo'):
            pag.metodo = body.get('metodo')
        if body.get('observacao') is not None:
            pag.observacao = (body.get('observacao') or '').strip()[:255]
        if body.get('data') is not None:
            d = _parse_data_request(body.get('data'))
            if d:
                pag.data_pagamento = d
        if 'conta_id' in body:
            cid = body.get('conta_id')
            pag.conta_id = int(cid) if cid not in (None, '', 'null') else None
        pag.save()
        _apply_banco_pagamento_cliente(pag)
        _api_log(request, "Editar pagamento (cliente)", "Pagamento", f"ID {pk} cliente {pag.cliente_id} R$ {float(pag.valor)}")
        return Response({
            'id': pag.id,
            'data': pag.data_pagamento.isoformat() if pag.data_pagamento else '',
            'valor': _safe_float(pag.valor),
            'metodo': pag.metodo or '',
            'conta_id': pag.conta_id,
            'observacao': pag.observacao or '',
        })

    def delete(self, request, pk):
        err = _requer_chefe_pagamento(request)
        if err:
            return err
        motivo, merr = _exigir_motivo_exclusao(request)
        if merr:
            return merr
        try:
            pag = Pagamento.objects.get(pk=pk)
        except Pagamento.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        cid = pag.cliente_id
        _reverse_banco_pagamento_cliente(pag)
        pag.delete()
        _api_log(
            request,
            "Excluir pagamento (cliente)",
            "Pagamento",
            f"ID {pk} cliente {cid}. Motivo: {motivo}",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class PagamentoFornecedorDetail(APIView):
    """PUT/PATCH/DELETE de pagamento a fornecedor."""

    def put(self, request, pk):
        err = _requer_chefe_pagamento(request)
        if err:
            return err
        try:
            pag = PagamentoFornecedor.objects.get(pk=pk)
        except PagamentoFornecedor.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        body = request.data or {}
        novo_valor = None
        if body.get('valor') is not None:
            try:
                novo_valor = Decimal(str(body.get('valor')).replace(',', '.'))
                if novo_valor <= 0:
                    return Response({'valor': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
            except (ValueError, TypeError):
                return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if body.get('metodo'):
            if body.get('metodo') not in METODO_PAGAMENTO_CHOICES:
                return Response({'error': 'Forma de pagamento inválida.'}, status=status.HTTP_400_BAD_REQUEST)
        if body.get('data') is not None and body.get('data') != '':
            if _parse_data_request(body.get('data')) is None:
                return Response({'data': ['Data inválida (use YYYY-MM-DD).']}, status=status.HTTP_400_BAD_REQUEST)
        if 'conta_id' in body and body.get('conta_id') not in (None, '', 'null'):
            try:
                ContaBanco.objects.get(pk=int(body.get('conta_id')))
            except (ValueError, TypeError, ContaBanco.DoesNotExist):
                return Response({'conta_id': ['Conta inválida.']}, status=status.HTTP_400_BAD_REQUEST)

        _reverse_banco_pagamento_fornecedor(pag)
        if novo_valor is not None:
            pag.valor = novo_valor
        if body.get('metodo'):
            pag.metodo = body.get('metodo')
        if body.get('observacao') is not None:
            pag.observacao = (body.get('observacao') or '').strip()[:255]
        if body.get('data') is not None:
            d = _parse_data_request(body.get('data'))
            if d:
                tz_br = ZoneInfo('America/Sao_Paulo')
                pag.data_pagamento = datetime.combine(d, datetime.min.time().replace(hour=12), tzinfo=tz_br)
        if 'conta_id' in body:
            cid = body.get('conta_id')
            pag.conta_id = int(cid) if cid not in (None, '', 'null') else None
        pag.save()
        _apply_banco_pagamento_fornecedor(pag)
        _api_log(request, "Editar pagamento (fornecedor)", "PagamentoFornecedor", f"ID {pk} fornecedor {pag.fornecedor_id} R$ {float(pag.valor)}")
        data_str = _data_historico_iso(pag.data_pagamento)
        return Response({
            'id': pag.id,
            'data': data_str,
            'valor': _safe_float(pag.valor),
            'metodo': pag.metodo or '',
            'conta_id': pag.conta_id,
            'observacao': pag.observacao or '',
        })

    def delete(self, request, pk):
        err = _requer_chefe_pagamento(request)
        if err:
            return err
        motivo, merr = _exigir_motivo_exclusao(request)
        if merr:
            return merr
        try:
            pag = PagamentoFornecedor.objects.get(pk=pk)
        except PagamentoFornecedor.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        fid = pag.fornecedor_id
        _reverse_banco_pagamento_fornecedor(pag)
        pag.delete()
        _api_log(
            request,
            "Excluir pagamento (fornecedor)",
            "PagamentoFornecedor",
            f"ID {pk} fornecedor {fid}. Motivo: {motivo}",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


# --- Caixa: histórico de recebimentos e pagamentos (raw SQL para evitar decimal.InvalidOperation no valor) ---
@method_decorator(csrf_exempt, name='dispatch')
class CaixaHistorico(APIView):
    def get(self, request):
        from django.db import connection
        try:
            raw_limit = request.GET.get('limit', 80)
            limit = min(int(raw_limit), 200) if raw_limit is not None else 80
        except (TypeError, ValueError):
            limit = 80
        try:
            tbl_pag = Pagamento._meta.db_table
            tbl_pf = PagamentoFornecedor._meta.db_table
            tbl_cli = Cliente._meta.db_table
            tbl_forn = Fornecedor._meta.db_table
            tbl_conta = ContaBanco._meta.db_table
            items = []
            with connection.cursor() as cursor:
                cursor.execute(
                    f"SELECT p.id, p.data_pagamento, CAST(p.valor AS REAL), COALESCE(p.metodo, ''), cb.nome, c.nome "
                    f"FROM {tbl_pag} p LEFT JOIN {tbl_conta} cb ON cb.id = p.conta_id "
                    f"LEFT JOIN {tbl_cli} c ON c.id = p.cliente_id ORDER BY p.data_pagamento DESC LIMIT %s",
                    [limit]
                )
                for r in cursor.fetchall():
                    id_, data_pag, val, metodo, conta_nome, nome = r[0], r[1], r[2], (r[3] or ''), (r[4] or ''), (r[5] or '')
                    data_str = _data_historico_iso(data_pag)
                    items.append({
                        'tipo': 'recebimento',
                        'id': id_,
                        'id_interno': f'c-{id_}',
                        'valor': _safe_float(val),
                        'data': data_str,
                        'metodo': metodo,
                        'conta_nome': conta_nome,
                        'nome': nome,
                    })
                cursor.execute(
                    f"SELECT pf.id, pf.data_pagamento, CAST(pf.valor AS REAL), COALESCE(pf.metodo, ''), cb.nome, f.nome "
                    f"FROM {tbl_pf} pf LEFT JOIN {tbl_conta} cb ON cb.id = pf.conta_id "
                    f"LEFT JOIN {tbl_forn} f ON f.id = pf.fornecedor_id ORDER BY pf.data_pagamento DESC LIMIT %s",
                    [limit]
                )
                for r in cursor.fetchall():
                    id_, data_pag, val, metodo, conta_nome, nome = r[0], r[1], r[2], (r[3] or ''), (r[4] or ''), (r[5] or '')
                    data_str = _data_historico_iso(data_pag)
                    items.append({
                        'tipo': 'pagamento',
                        'id': id_,
                        'id_interno': f'f-{id_}',
                        'valor': _safe_float(val),
                        'data': data_str,
                        'metodo': metodo,
                        'conta_nome': conta_nome,
                        'nome': nome,
                    })
            items.sort(key=lambda x: (x['data'] or '', x['id']), reverse=True)
            items = items[:limit]
            # #region agent log
            if items:
                try:
                    _log_path = os.path.join(os.path.dirname(__file__), '..', '..', 'debug-46f6aa.log')
                    _first = items[0]
                    _payload = {'location': 'views_api.CaixaHistorico.get', 'message': 'primeiro item retornado', 'data': {'data': _first.get('data'), 'tipo': _first.get('tipo'), 'id': _first.get('id')}, 'timestamp': int(datetime.now(ZoneInfo('America/Sao_Paulo')).timestamp() * 1000), 'hypothesisId': 'H4'}
                    with open(_log_path, 'a', encoding='utf-8') as _f:
                        _f.write(json.dumps(_payload) + '\n')
                except Exception:
                    pass
            # #endregion
            return Response({'items': items})
        except Exception as e:
            return Response({'items': [], 'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


# --- Conta: movimentos e atualizar saldo ---
@method_decorator(csrf_exempt, name='dispatch')
class ContaMovimentos(APIView):
    def get(self, request, pk):
        conta = ContaBanco.objects.get(pk=pk)
        movs = MovimentoBanco.objects.filter(conta=conta).order_by('-data')[:50]
        out = [{'id': m.id, 'data': m.data.isoformat() if m.data else '', 'tipo': m.tipo, 'descricao': m.descricao, 'valor': float(m.valor)} for m in movs]
        return Response({'conta': {'id': conta.id, 'nome': conta.nome, 'saldo': float(conta.saldo_atual)}, 'movimentos': out})

    def post(self, request, pk):
        conta = ContaBanco.objects.get(pk=pk)
        tipo = request.data.get('tipo')  # 'entrada' | 'saida'
        descricao = request.data.get('descricao', '').strip()
        valor = request.data.get('valor')
        if tipo not in ('entrada', 'saida') or not descricao or valor is None:
            return Response({'error': 'tipo, descricao e valor obrigatórios'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            v = Decimal(str(valor).replace(',', '.'))
            if v <= 0:
                return Response({'valor': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
            MovimentoBanco.objects.create(conta=conta, tipo=tipo, descricao=descricao, valor=v)
            if tipo == 'entrada':
                conta.saldo_atual += v
            else:
                conta.saldo_atual -= v
            conta.save()
            _api_log(request, tipo.capitalize() + " banco", "MovimentoBanco", f"{conta.nome} - {descricao} R$ {float(v)}")
            return Response({'success': True}, status=status.HTTP_201_CREATED)
        except (ValueError, TypeError):
            return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class ContaAtualizarSaldo(APIView):
    def post(self, request, pk):
        conta = ContaBanco.objects.get(pk=pk)
        saldo = request.data.get('saldo')
        try:
            conta.saldo_atual = Decimal(str(saldo).replace(',', '.'))
            conta.save()
            _api_log(request, "Atualizar saldo", "ContaBanco", f"{conta.nome} = R$ {float(conta.saldo_atual)}")
            return Response({'id': conta.id, 'nome': conta.nome, 'saldo': float(conta.saldo_atual)})
        except (ValueError, TypeError):
            return Response({'saldo': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


# --- Cliente detalhe ---
@method_decorator(csrf_exempt, name='dispatch')
class ClienteDetalhe(APIView):
    def get(self, request, pk):
        cliente = Cliente.objects.get(pk=pk)
        vendas = (
            Venda.objects.filter(cliente=cliente, cancelada=False)
            .select_related('cliente')
            .prefetch_related('itens__produto')
            .order_by('-data_lancamento', '-id')
        )
        pagamentos = Pagamento.objects.filter(cliente=cliente).select_related('conta').order_by('-data_pagamento')
        total_vendas = _safe_float(sum(_safe_float(v.total_venda) for v in vendas))
        total_pago = _safe_float(sum(_safe_float(p.valor) for p in pagamentos))
        saldo = _safe_float(total_vendas - total_pago)
        vendas_data = []
        for v in vendas:
            itens = [{'produto': item.produto.nome, 'quantidade': item.quantidade, 'preco_unitario': _safe_float(item.preco_unitario), 'total_item': _safe_float(item.quantidade * item.preco_unitario)} for item in v.itens.all()]
            vendas_data.append({
                'id': v.id,
                'data': v.data_venda.date().isoformat() if v.data_venda else '',
                'data_lancamento': _lancamento_iso_datetime_br(getattr(v, 'data_lancamento', None)),
                'total': _safe_float(v.total_venda),
                'itens': itens,
                'marcada_paga': bool(getattr(v, 'marcada_paga', False)),
            })
        pagamentos_data = [
            {
                'id': p.id,
                'data': p.data_pagamento.isoformat() if hasattr(p.data_pagamento, 'isoformat') else str(p.data_pagamento)[:10],
                'valor': _safe_float(p.valor),
                'metodo': getattr(p, 'metodo', '') or '',
                'conta_nome': p.conta.nome if p.conta_id and p.conta else '',
                'conta_id': p.conta_id,
                'observacao': (p.observacao or '') if hasattr(p, 'observacao') else '',
            }
            for p in pagamentos[:50]
        ]
        return Response({
            'cliente': {'id': cliente.id, 'nome': cliente.nome, 'telefone': cliente.telefone or '', 'cpf': cliente.cpf or '', 'cnpj': cliente.cnpj or ''},
            'total_vendas': total_vendas, 'total_pago': total_pago, 'saldo_devedor': saldo,
            'vendas': vendas_data, 'pagamentos': pagamentos_data,
        })


# --- Preços por produto (cliente) - só chefe usa no front ---
@method_decorator(csrf_exempt, name='dispatch')
class ClientePrecosProdutos(APIView):
    """Listar e definir preços que este cliente paga por produto (cadastro do chefe)."""
    def get(self, request, pk):
        cliente = Cliente.objects.get(pk=pk)
        precos = PrecoClienteProduto.objects.filter(cliente=cliente).select_related('produto').order_by('produto__nome')
        data = [
            {'id': p.id, 'produto_id': p.produto_id, 'produto_nome': p.produto.nome, 'preco': float(p.preco)}
            for p in precos
        ]
        return Response(data)

    def post(self, request, pk):
        """Um preço: { "produto_id": 1, "preco": 10.50 }
        Vários de uma vez: { "updates": [ {"produto_id": 1, "preco": 10.5}, ... ] } (máx. 500 itens)"""
        try:
            cliente = Cliente.objects.get(pk=pk)
        except Cliente.DoesNotExist:
            return Response({'error': 'Cliente não encontrado'}, status=status.HTTP_404_NOT_FOUND)
        data = getattr(request, 'data', None) or {}
        if not isinstance(data, dict) and hasattr(request, 'body'):
            try:
                data = json.loads(request.body.decode('utf-8')) if request.body else {}
            except Exception:
                data = {}
        if not isinstance(data, dict):
            data = {}

        updates_bulk = data.get('updates')
        if isinstance(updates_bulk, list) and len(updates_bulk) > 0:
            if len(updates_bulk) > 500:
                return Response(
                    {'error': 'No máximo 500 produtos por requisição'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            saved = []
            errors = []
            for idx, u in enumerate(updates_bulk):
                if not isinstance(u, dict):
                    errors.append({'index': idx, 'error': 'Item inválido'})
                    continue
                produto_id = u.get('produto_id')
                preco = u.get('preco')
                if produto_id is None or preco is None:
                    errors.append({'index': idx, 'error': 'produto_id e preco obrigatórios'})
                    continue
                try:
                    produto_id = int(produto_id)
                except (ValueError, TypeError):
                    errors.append({'index': idx, 'produto_id': produto_id, 'error': 'produto_id inválido'})
                    continue
                try:
                    preco_val = Decimal(str(preco).replace(',', '.'))
                    if preco_val < 0:
                        errors.append({'index': idx, 'produto_id': produto_id, 'error': 'preço deve ser >= 0'})
                        continue
                except (ValueError, TypeError):
                    errors.append({'index': idx, 'produto_id': produto_id, 'error': 'preço inválido'})
                    continue
                prod = Produto.objects.filter(pk=produto_id).first()
                if not prod:
                    errors.append({'index': idx, 'produto_id': produto_id, 'error': 'Produto não encontrado'})
                    continue
                if not prod.ativo:
                    errors.append(
                        {'index': idx, 'produto_id': produto_id, 'error': 'Produto inativo no cadastro'}
                    )
                    continue
                try:
                    obj, created = PrecoClienteProduto.objects.update_or_create(
                        cliente=cliente,
                        produto_id=produto_id,
                        defaults={'preco': preco_val},
                    )
                    saved.append(
                        {
                            'id': obj.id,
                            'produto_id': obj.produto_id,
                            'produto_nome': obj.produto.nome,
                            'preco': float(obj.preco),
                            'created': created,
                        }
                    )
                    _api_log(
                        request,
                        'Editar' if not created else 'Criar',
                        'PreçoClienteProduto',
                        f'Cliente {cliente.nome} — {prod.nome}: R$ {float(preco_val)} (lote)',
                    )
                except Exception as e:
                    errors.append({'index': idx, 'produto_id': produto_id, 'error': str(e)})
            return Response(
                {
                    'ok': len(saved),
                    'failed': len(errors),
                    'saved': saved,
                    'errors': errors,
                },
                status=status.HTTP_200_OK,
            )

        produto_id = data.get('produto_id')
        preco = data.get('preco')
        if produto_id is None or preco is None:
            return Response({'error': 'produto_id e preco são obrigatórios'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            produto_id = int(produto_id)
        except (ValueError, TypeError):
            return Response({'produto_id': ['Deve ser um número']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            preco_val = Decimal(str(preco).replace(',', '.'))
            if preco_val < 0:
                return Response({'preco': ['Deve ser >= 0']}, status=status.HTTP_400_BAD_REQUEST)
        except (ValueError, TypeError):
            return Response({'preco': ['Valor inválido']}, status=status.HTTP_400_BAD_REQUEST)
        prod = Produto.objects.filter(pk=produto_id).first()
        if not prod:
            return Response({'produto_id': ['Produto não encontrado']}, status=status.HTTP_400_BAD_REQUEST)
        if not prod.ativo:
            return Response(
                {'produto_id': ['Produto inativo no cadastro; reative-o em Cadastro se precisar definir preço.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            obj, created = PrecoClienteProduto.objects.update_or_create(
                cliente=cliente, produto_id=produto_id,
                defaults={'preco': preco_val}
            )
            _api_log(request, "Editar" if not created else "Criar", "PreçoClienteProduto",
                     f"Cliente {cliente.nome} — {prod.nome}: R$ {float(preco_val)}")
            return Response(
                {'id': obj.id, 'produto_id': obj.produto_id, 'produto_nome': obj.produto.nome, 'preco': float(obj.preco)},
                status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
            )
        except Exception as e:
            return Response(
                {'error': 'Erro ao salvar preço', 'detail': str(e)},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )

    def delete(self, request, pk):
        """Remover preço: ?produto_id=1 ou body { "produto_id": 1 }"""
        cliente = Cliente.objects.get(pk=pk)
        produto_id = request.GET.get('produto_id') or (request.data.get('produto_id') if request.data else None)
        if not produto_id:
            return Response({'error': 'produto_id obrigatório'}, status=status.HTTP_400_BAD_REQUEST)
        deleted, _ = PrecoClienteProduto.objects.filter(cliente=cliente, produto_id=produto_id).delete()
        if deleted:
            _api_log(request, "Excluir", "PreçoClienteProduto", f"Cliente ID {pk} — produto {produto_id}")
            return Response(status=status.HTTP_204_NO_CONTENT)
        return Response(status=status.HTTP_404_NOT_FOUND)


# --- Fornecedor: materiais vinculados (fornecedor padrão) ---
@method_decorator(csrf_exempt, name='dispatch')
class FornecedorMateriais(APIView):
    """Lista produtos cujo fornecedor é este (proxy legado de materiais)."""
    def get(self, request, pk):
        materiais = Produto.objects.filter(fornecedor_id=pk, ativo=True).order_by('nome')
        data = [
            {'id': m.id, 'nome': m.nome, 'preco_unitario_base': float(m.preco_custo or 0)}
            for m in materiais
        ]
        return Response(data)


# --- Fornecedor: produtos vinculados ---
@method_decorator(csrf_exempt, name='dispatch')
class FornecedorProdutos(APIView):
    """Lista produtos cujo fornecedor é este."""
    def get(self, request, pk):
        produtos = Produto.objects.filter(fornecedor_id=pk, ativo=True).order_by('nome')
        data = [
            {
                'id': p.id,
                'nome': p.nome,
                'preco_venda': float(p.preco_venda or 0),
                'preco_custo': float(p.preco_custo or 0),
                'estoque_atual': int(p.estoque_atual or 0),
                'ativo': bool(p.ativo),
                'eh_insumo': False,
            }
            for p in produtos
        ]
        return Response(data)


# --- Fornecedor detalhe ---
@method_decorator(csrf_exempt, name='dispatch')
class FornecedorDetalhe(APIView):
    def get(self, request, pk):
        import traceback
        from django.db import connection
        try:
            fornecedor = Fornecedor.objects.get(pk=pk)
            compras_prod = CompraProduto.objects.filter(fornecedor=fornecedor).select_related('produto', 'ordem')

            def _compra_linha_conta_saldo(c):
                return c.ordem_id is None or not c.ordem.cancelada

            total_compras = _safe_float(
                sum(_safe_float(c.total_compra) for c in compras_prod if _compra_linha_conta_saldo(c))
            )
            # Pagamentos: usar raw SQL para evitar decimal.InvalidOperation ao ler valor fora do range do Decimal
            table = PagamentoFornecedor._meta.db_table
            conta_table = ContaBanco._meta.db_table
            with connection.cursor() as cursor:
                cursor.execute(
                    f"SELECT COALESCE(SUM(CAST(valor AS REAL)), 0) FROM {table} WHERE fornecedor_id = %s",
                    [pk]
                )
                row = cursor.fetchone()
                total_pago = _safe_float(row[0] if row else 0)
                cursor.execute(
                    f"SELECT pf.id, pf.data_pagamento, pf.valor, COALESCE(pf.metodo, ''), cb.nome, pf.conta_id, COALESCE(pf.observacao, '') FROM {table} pf "
                    f"LEFT JOIN {conta_table} cb ON cb.id = pf.conta_id WHERE pf.fornecedor_id = %s ORDER BY pf.data_pagamento DESC LIMIT 50",
                    [pk]
                )
                rows = cursor.fetchall()
            pagamentos_data = []
            for r in rows:
                id_, data_pag, val, metodo, conta_nome = r[0], r[1], r[2], (r[3] or ''), (r[4] or '')
                conta_id_raw = r[5] if len(r) > 5 else None
                obs = (r[6] or '') if len(r) > 6 else ''
                data_str = _data_historico_iso(data_pag)
                pagamentos_data.append({
                    'id': id_, 'data': data_str, 'valor': _safe_float(val), 'metodo': metodo, 'conta_nome': conta_nome,
                    'conta_id': int(conta_id_raw) if conta_id_raw is not None else None,
                    'observacao': obs,
                })
            saldo = _safe_float(total_compras - total_pago)
            linhas = []
            for c in compras_prod:
                if c.ordem_id and c.ordem:
                    linha_mp = bool(c.ordem.marcada_paga)
                else:
                    linha_mp = bool(getattr(c, 'marcada_paga', False))
                linhas.append(
                    {
                        'sort_dt': c.data_compra,
                        'id': f'prod-{c.id}',
                        'ordem_id': c.ordem_id,
                        'ordem_cancelada': bool(c.ordem_id and c.ordem.cancelada),
                        'ordem_numero_venda_fornecedor': (
                            (c.ordem.numero_venda_fornecedor or '').strip()
                            if c.ordem_id and c.ordem else ''
                        ),
                        'data': c.data_compra.date().isoformat() if c.data_compra else '',
                        'material': c.produto.nome,
                        'quantidade': int(c.quantidade),
                        'preco_unitario': _safe_float(c.preco_no_dia),
                        'total': _safe_float(c.total_compra),
                        'marcada_paga': linha_mp,
                    }
                )
            linhas.sort(
                key=lambda x: x["sort_dt"].timestamp() if x["sort_dt"] is not None else 0.0,
                reverse=True,
            )
            compras_data = [{k: v for k, v in row.items() if k != 'sort_dt'} for row in linhas]
            return Response({
                'fornecedor': {'id': fornecedor.id, 'nome': fornecedor.nome, 'telefone': fornecedor.telefone or ''},
                'total_compras': total_compras, 'total_pago': total_pago, 'saldo_devedor': saldo,
                'compras': compras_data, 'pagamentos': pagamentos_data,
            })
        except Fornecedor.DoesNotExist:
            return Response({'error': 'Fornecedor não encontrado'}, status=status.HTTP_404_NOT_FOUND)
        except Exception as e:
            try:
                log_path = os.path.join(os.path.dirname(__file__), '..', 'debug-46f6aa.log')
                with open(log_path, 'a', encoding='utf-8') as f:
                    f.write(json.dumps({'message': 'FornecedorDetalhe.get error', 'pk': pk, 'error': str(e), 'traceback': traceback.format_exc()}) + '\n')
            except Exception:
                pass
            return Response({'error': str(e)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)

    def post(self, request, pk):
        """Registrar pagamento ao fornecedor"""
        valor = request.data.get('valor')
        metodo = request.data.get('metodo')
        observacao = (request.data.get('observacao') or '').strip()[:255]
        if valor is None:
            return Response({'valor': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        if not metodo or metodo not in METODO_PAGAMENTO_CHOICES:
            return Response({'error': 'Forma de pagamento obrigatória. Opções: Pix, Dinheiro, Cartão crédito, Cartão débito, Cheque.'}, status=status.HTTP_400_BAD_REQUEST)
        conta_id = request.data.get('conta_id')
        conta_obj = ContaBanco.objects.filter(pk=conta_id).first() if conta_id else None
        data_enviada = _parse_data_request(request.data.get('data'))
        try:
            v = Decimal(str(valor).replace(',', '.'))
            fornecedor = Fornecedor.objects.get(pk=pk)
            data_hoje = data_enviada or _data_hora_negocio()[0]
            tz_br = ZoneInfo('America/Sao_Paulo')
            data_hora_gravar = datetime.combine(data_hoje, datetime.min.time().replace(hour=12), tzinfo=tz_br)
            PagamentoFornecedor.objects.create(fornecedor_id=pk, valor=v, metodo=metodo, observacao=observacao, conta=conta_obj, data_pagamento=data_hora_gravar)
            _api_log(request, "Pagamento (fornecedor)", "Caixa", f"Fornecedor {fornecedor.nome} (ID {pk}) - R$ {float(v)}")
            return Response({'success': True}, status=status.HTTP_201_CREATED)
        except (ValueError, TypeError):
            return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class FornecedorCompraMarcacaoPaga(APIView):
    """Marca ordem ou linha avulsa como paga (controle manual; não substitui pagamento lançado)."""

    def patch(self, request, pk):
        try:
            from .views_auth import _is_chefe

            if not _is_chefe(request):
                return Response({'error': 'Apenas o chefe pode alterar.'}, status=status.HTTP_403_FORBIDDEN)
        except Exception:
            return Response({'error': 'Apenas o chefe pode alterar.'}, status=status.HTTP_403_FORBIDDEN)
        fornecedor_ctx = Fornecedor.objects.filter(pk=pk).first()
        if not fornecedor_ctx:
            return Response({'error': 'Fornecedor não encontrado'}, status=status.HTTP_404_NOT_FOUND)
        fnome = fornecedor_ctx.nome or 'Fornecedor'
        body = getattr(request, 'data', None) or {}
        if not isinstance(body, dict) and hasattr(request, 'body'):
            try:
                body = json.loads(request.body.decode('utf-8')) if request.body else {}
            except Exception:
                body = {}
        if not isinstance(body, dict):
            body = {}
        if 'marcada_paga' not in body:
            return Response({'error': 'marcada_paga é obrigatório'}, status=status.HTTP_400_BAD_REQUEST)
        mp = bool(body.get('marcada_paga'))
        est_paga = 'marcada como paga' if mp else 'desmarcada (em aberto)'
        ordem_id = body.get('ordem_id')
        linha_id = body.get('linha_id')
        if ordem_id is not None and linha_id is not None:
            return Response(
                {'error': 'Use ordem_id ou linha_id, não os dois'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if ordem_id is not None:
            try:
                oid = int(ordem_id)
            except (ValueError, TypeError):
                return Response({'error': 'ordem_id inválido'}, status=status.HTTP_400_BAD_REQUEST)
            o = OrdemCompra.objects.filter(pk=oid, fornecedor_id=pk).first()
            if not o:
                return Response({'error': 'Ordem não encontrada neste fornecedor'}, status=status.HTTP_404_NOT_FOUND)
            o.marcada_paga = mp
            o.save(update_fields=['marcada_paga'])
            _api_log(
                request,
                'Editar',
                'OrdemCompra',
                f'Fornecedor «{fnome}» — Ordem nº {oid} — {est_paga}',
            )
            return Response({'ok': True, 'ordem_id': oid, 'marcada_paga': mp})
        if linha_id is not None:
            s = str(linha_id).strip()
            if s.startswith('mat-') or s.startswith('prod-'):
                try:
                    cid = int(s.split('-', 1)[1])
                except (ValueError, IndexError):
                    return Response({'error': 'linha_id inválido'}, status=status.HTTP_400_BAD_REQUEST)
                c = CompraProduto.objects.filter(pk=cid, fornecedor_id=pk).select_related('ordem', 'produto').first()
                if not c:
                    return Response({'error': 'Linha não encontrada'}, status=status.HTTP_404_NOT_FOUND)
                if c.ordem_id and c.ordem:
                    c.ordem.marcada_paga = mp
                    c.ordem.save(update_fields=['marcada_paga'])
                    log_msg = f'Fornecedor «{fnome}» — Ordem nº {c.ordem.id} — {est_paga}'
                else:
                    c.marcada_paga = mp
                    c.save(update_fields=['marcada_paga'])
                    prod_nome = c.produto.nome if getattr(c, 'produto', None) else 'produto'
                    log_msg = f'Fornecedor «{fnome}» — Compra avulsa (produto: {prod_nome}) — {est_paga}'
            else:
                return Response(
                    {'error': 'linha_id deve ser mat-<id> ou prod-<id>'},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            _api_log(request, 'Editar', 'Compra', log_msg)
            return Response({'ok': True, 'linha_id': s, 'marcada_paga': mp})
        return Response({'error': 'Informe ordem_id ou linha_id'}, status=status.HTTP_400_BAD_REQUEST)


# --- Funcionários ---
def _funcionario_para_json(f):
    total_he = f.total_horas_extras
    total_pago = f.total_pago
    saldo = (Decimal(f.salario) + total_he) - total_pago
    return {
        'id': f.id,
        'nome': f.nome,
        'ativo': f.ativo,
        'salario': float(f.salario),
        'observacao': f.observacao or '',
        'total_horas_extras': float(total_he),
        'total_pago': float(total_pago),
        'saldo_devedor': float(saldo),
    }


@method_decorator(csrf_exempt, name='dispatch')
class FuncionarioListCreate(APIView):
    def get(self, request):
        qs = Funcionario.objects.filter(ativo=True).order_by('nome')
        out = [_funcionario_para_json(f) for f in qs]
        return Response(out)

    def post(self, request):
        data = request.data
        nome = (data.get('nome') or '').strip()
        if not nome:
            return Response({'nome': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        salario = data.get('salario', 0)
        try:
            salario = Decimal(str(salario).replace(',', '.'))
        except (ValueError, TypeError):
            salario = Decimal('0')
        obs = (data.get('observacao') or '').strip()[:2000]
        f = Funcionario.objects.create(nome=nome, salario=salario, observacao=obs or None)
        return Response(_funcionario_para_json(f), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class FuncionarioDetail(APIView):
    def get(self, request, pk):
        try:
            f = Funcionario.objects.get(pk=pk)
        except Funcionario.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        out = _funcionario_para_json(f)
        out['horas_extras'] = [
            {
                'id': he.id,
                'quantidade_horas': float(he.quantidade_horas),
                'valor_hora': float(he.valor_hora),
                'valor_total': float(he.valor_total),
                'data_referencia': he.data_referencia.isoformat() if he.data_referencia else None,
                'observacao': he.observacao or '',
            }
            for he in f.horas_extras.all()[:100]
        ]
        out['pagamentos'] = [
            {
                'id': p.id,
                'data_pagamento': p.data_pagamento.isoformat() if p.data_pagamento else '',
                'valor': float(p.valor),
                'observacao': p.observacao or '',
            }
            for p in f.pagamentos.all()[:100]
        ]
        return Response(out)

    def put(self, request, pk):
        try:
            f = Funcionario.objects.get(pk=pk)
        except Funcionario.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        data = request.data
        if data.get('nome') is not None:
            f.nome = (data.get('nome') or '').strip() or f.nome
        if 'salario' in data:
            try:
                f.salario = Decimal(str(data['salario']).replace(',', '.'))
            except (ValueError, TypeError):
                pass
        if 'observacao' in data:
            f.observacao = (data.get('observacao') or '').strip()[:2000] or None
        if 'ativo' in data:
            f.ativo = bool(data['ativo'])
        f.save()
        return Response(_funcionario_para_json(f))

    def delete(self, request, pk):
        try:
            f = Funcionario.objects.get(pk=pk)
        except Funcionario.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        f.ativo = False
        f.save()
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class FuncionarioHoraExtraCreate(APIView):
    def post(self, request, pk):
        try:
            f = Funcionario.objects.get(pk=pk)
        except Funcionario.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        data = request.data
        qtd = data.get('quantidade_horas') or 0
        valor_hora = data.get('valor_hora') or 0
        valor_total = data.get('valor_total') or 0
        try:
            qtd = Decimal(str(qtd).replace(',', '.'))
            valor_hora = Decimal(str(valor_hora).replace(',', '.'))
            valor_total = Decimal(str(valor_total).replace(',', '.'))
        except (ValueError, TypeError):
            return Response({'quantidade_horas': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if valor_total == 0 and qtd and valor_hora:
            valor_total = qtd * valor_hora
        data_ref = data.get('data_referencia')
        if data_ref:
            try:
                from datetime import date
                data_ref = date.fromisoformat(str(data_ref)[:10])
            except (ValueError, TypeError):
                data_ref = None
        else:
            data_ref = None
        obs = (data.get('observacao') or '')[:255]
        he = FuncionarioHoraExtra.objects.create(
            funcionario=f,
            quantidade_horas=qtd,
            valor_hora=valor_hora,
            valor_total=valor_total,
            data_referencia=data_ref,
            observacao=obs,
        )
        return Response({
            'id': he.id,
            'quantidade_horas': float(he.quantidade_horas),
            'valor_hora': float(he.valor_hora),
            'valor_total': float(he.valor_total),
            'data_referencia': he.data_referencia.isoformat() if he.data_referencia else None,
            'observacao': he.observacao or '',
        }, status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class FuncionarioHoraExtraDelete(APIView):
    def delete(self, request, pk, he_pk):
        try:
            he = FuncionarioHoraExtra.objects.get(pk=he_pk, funcionario_id=pk)
        except FuncionarioHoraExtra.DoesNotExist:
            return Response(status=status.HTTP_404_NOT_FOUND)
        he.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class FuncionarioPagamentoCreate(APIView):
    def post(self, request, pk):
        try:
            f = Funcionario.objects.get(pk=pk)
        except Funcionario.DoesNotExist:
            return Response({'detail': 'Não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        data = request.data
        valor = data.get('valor')
        data_pag = data.get('data_pagamento')
        if valor is None:
            return Response({'valor': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            valor = Decimal(str(valor).replace(',', '.'))
        except (ValueError, TypeError):
            return Response({'valor': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
        if valor <= 0:
            return Response({'valor': ['Deve ser positivo']}, status=status.HTTP_400_BAD_REQUEST)
        from datetime import date
        from django.utils import timezone
        if data_pag:
            try:
                data_pag = date.fromisoformat(str(data_pag)[:10])
            except (ValueError, TypeError):
                data_pag = timezone.now().date()
        else:
            data_pag = timezone.now().date()
        obs = (data.get('observacao') or '')[:255]
        p = FuncionarioPagamento.objects.create(funcionario=f, data_pagamento=data_pag, valor=valor, observacao=obs)
        return Response({
            'id': p.id,
            'data_pagamento': p.data_pagamento.isoformat(),
            'valor': float(p.valor),
            'observacao': p.observacao or '',
        }, status=status.HTTP_201_CREATED)


def _requer_acesso_precificacao(request):
    if not getattr(request.user, "is_authenticated", False):
        return Response({"error": "Não autenticado."}, status=status.HTTP_401_UNAUTHORIZED)
    try:
        from .views_auth import _pode_acessar_precificacao

        if not _pode_acessar_precificacao(request):
            return Response(
                {"error": "Você não tem permissão para acessar a precificação."},
                status=status.HTTP_403_FORBIDDEN,
            )
    except Exception:
        return Response(
            {"error": "Você não tem permissão para acessar a precificação."},
            status=status.HTTP_403_FORBIDDEN,
        )
    return None


def _owner_precificacao(request, body=None):
    """Resolve o dono das precificações. Não-chefe: sempre request.user. Chefe: ?usuario_id= ou body."""
    from .views_auth import _is_chefe
    from django.contrib.auth import get_user_model

    UserModel = get_user_model()
    owner = request.user
    if not _is_chefe(request):
        return owner, None

    uid = None
    if body and isinstance(body, dict):
        uid = body.get("usuario_id") or body.get("usuarioId")
    if uid is None:
        uid = request.query_params.get("usuario_id") or request.query_params.get("usuarioId")
    if uid is None or uid == "" or str(uid) == str(request.user.id):
        return owner, None
    try:
        uid_int = int(uid)
    except (TypeError, ValueError):
        return None, Response(
            {"error": "usuario_id inválido."},
            status=status.HTTP_400_BAD_REQUEST,
        )
    try:
        other = UserModel.objects.get(pk=uid_int, is_active=True)
    except UserModel.DoesNotExist:
        return None, Response(
            {"error": "Usuário não encontrado."},
            status=status.HTTP_404_NOT_FOUND,
        )
    return other, None


def _precificacao_shopee_payload(obj):
    return {
        "id": obj.id,
        "nome": obj.nome,
        "usuarioId": obj.usuario_id,
        "dataIso": obj.atualizado_em.isoformat(),
        "mesReferencia": obj.mes_referencia or "",
        "nfPercent": obj.nf_percent or "70",
        "impostoPercent": obj.imposto_percent or "10",
        "linhas": obj.linhas if isinstance(obj.linhas, list) else [],
    }


@method_decorator(csrf_exempt, name="dispatch")
class PrecificacaoShopeeListCreate(APIView):
    """Lista e grava precificações Shopee (isoladas por usuário; chefe pode optar por outro)."""

    def get(self, request):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        owner, err_owner = _owner_precificacao(request)
        if err_owner:
            return err_owner
        qs = PrecificacaoShopee.objects.filter(usuario=owner).order_by("-atualizado_em")
        return Response([_precificacao_shopee_payload(p) for p in qs])

    def post(self, request):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        body = request.data or {}
        owner, err_owner = _owner_precificacao(request, body)
        if err_owner:
            return err_owner
        nome = (body.get("nome") or "").strip()
        if not nome:
            return Response({"nome": ["Informe o nome da precificação."]}, status=status.HTTP_400_BAD_REQUEST)
        mes_ref = (body.get("mesReferencia") or body.get("mes_referencia") or "")[:7]
        nf_p = str(body.get("nfPercent") or body.get("nf_percent") or "70")[:20]
        imp_p = str(body.get("impostoPercent") or body.get("imposto_percent") or "10")[:20]
        linhas = body.get("linhas")
        if not isinstance(linhas, list):
            linhas = []
        if not mes_ref:
            mes_ref = timezone.now().strftime("%Y-%m")
        obj, created = PrecificacaoShopee.objects.update_or_create(
            usuario=owner,
            nome=nome,
            defaults={
                "mes_referencia": mes_ref,
                "nf_percent": nf_p,
                "imposto_percent": imp_p,
                "linhas": linhas,
            },
        )
        _api_log(
            request,
            "Salvar precificação Shopee",
            "PrecificacaoShopee",
            f"{obj.nome} (ID {obj.id}, user {owner.id})",
        )
        return Response(
            _precificacao_shopee_payload(obj),
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


@method_decorator(csrf_exempt, name="dispatch")
class PrecificacaoShopeeDelete(APIView):
    """Remove uma precificação Shopee do dono efetivo."""

    def delete(self, request, pk):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        owner, err_owner = _owner_precificacao(request)
        if err_owner:
            return err_owner
        try:
            obj = PrecificacaoShopee.objects.get(pk=pk, usuario=owner)
        except PrecificacaoShopee.DoesNotExist:
            return Response({"error": "Precificação não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        nome = obj.nome
        obj_id = obj.id
        obj.delete()
        _api_log(
            request,
            "Excluir precificação Shopee",
            "PrecificacaoShopee",
            f"{nome} (ID {obj_id})",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


def _precificacao_tiktok_payload(obj):
    return {
        "id": obj.id,
        "nome": obj.nome,
        "usuarioId": obj.usuario_id,
        "dataIso": obj.atualizado_em.isoformat(),
        "mesReferencia": obj.mes_referencia or "",
        "nfPercent": obj.nf_percent or "70",
        "impostoPercent": obj.imposto_percent or "10",
        "afiliadoPercent": obj.afiliado_percent or "0",
        "comissaoPercent": obj.comissao_percent or "6",
        "comissaoCap": obj.comissao_cap or "50",
        "tarifaItem": obj.tarifa_item or "4",
        "ptePercent": obj.pte_percent or "6",
        "pteCap": obj.pte_cap or "50",
        "participarPte": bool(obj.participar_pte),
        "linhas": obj.linhas if isinstance(obj.linhas, list) else [],
    }


@method_decorator(csrf_exempt, name="dispatch")
class PrecificacaoTiktokListCreate(APIView):
    """Lista e grava precificações TikTok Shop (isoladas por usuário)."""

    def get(self, request):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        owner, err_owner = _owner_precificacao(request)
        if err_owner:
            return err_owner
        qs = PrecificacaoTiktok.objects.filter(usuario=owner).order_by("-atualizado_em")
        return Response([_precificacao_tiktok_payload(p) for p in qs])

    def post(self, request):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        body = request.data or {}
        owner, err_owner = _owner_precificacao(request, body)
        if err_owner:
            return err_owner
        nome = (body.get("nome") or "").strip()
        if not nome:
            return Response({"nome": ["Informe o nome da precificação."]}, status=status.HTTP_400_BAD_REQUEST)
        mes_ref = (body.get("mesReferencia") or body.get("mes_referencia") or "")[:7]
        nf_p = str(body.get("nfPercent") or body.get("nf_percent") or "70")[:20]
        imp_p = str(body.get("impostoPercent") or body.get("imposto_percent") or "10")[:20]
        afil_p = str(body.get("afiliadoPercent") or body.get("afiliado_percent") or "0")[:20]
        com_p = str(body.get("comissaoPercent") or body.get("comissao_percent") or "6")[:20]
        com_cap = str(body.get("comissaoCap") or body.get("comissao_cap") or "50")[:20]
        tar_item = str(body.get("tarifaItem") or body.get("tarifa_item") or "4")[:20]
        pte_p = str(body.get("ptePercent") or body.get("pte_percent") or "6")[:20]
        pte_cap = str(body.get("pteCap") or body.get("pte_cap") or "50")[:20]
        part_pte_raw = body.get("participarPte", body.get("participar_pte", True))
        part_pte = bool(part_pte_raw) if not isinstance(part_pte_raw, str) else part_pte_raw.lower() not in ("0", "false", "no", "")
        linhas = body.get("linhas")
        if not isinstance(linhas, list):
            linhas = []
        if not mes_ref:
            mes_ref = timezone.now().strftime("%Y-%m")
        obj, created = PrecificacaoTiktok.objects.update_or_create(
            usuario=owner,
            nome=nome,
            defaults={
                "mes_referencia": mes_ref,
                "nf_percent": nf_p,
                "imposto_percent": imp_p,
                "afiliado_percent": afil_p,
                "comissao_percent": com_p,
                "comissao_cap": com_cap,
                "tarifa_item": tar_item,
                "pte_percent": pte_p,
                "pte_cap": pte_cap,
                "participar_pte": part_pte,
                "linhas": linhas,
            },
        )
        _api_log(
            request,
            "Salvar precificação TikTok Shop",
            "PrecificacaoTiktok",
            f"{obj.nome} (ID {obj.id}, user {owner.id})",
        )
        return Response(
            _precificacao_tiktok_payload(obj),
            status=status.HTTP_201_CREATED if created else status.HTTP_200_OK,
        )


@method_decorator(csrf_exempt, name="dispatch")
class PrecificacaoTiktokDelete(APIView):
    """Remove uma precificação TikTok Shop do dono efetivo."""

    def delete(self, request, pk):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        owner, err_owner = _owner_precificacao(request)
        if err_owner:
            return err_owner
        try:
            obj = PrecificacaoTiktok.objects.get(pk=pk, usuario=owner)
        except PrecificacaoTiktok.DoesNotExist:
            return Response({"error": "Precificação não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        nome = obj.nome
        obj_id = obj.id
        obj.delete()
        _api_log(
            request,
            "Excluir precificação TikTok Shop",
            "PrecificacaoTiktok",
            f"{nome} (ID {obj_id})",
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name="dispatch")
class PrecificacaoUsuariosList(APIView):
    """Lista usuários elegíveis para o select do chefe (quem pode precificar)."""

    def get(self, request):
        err = _requer_acesso_precificacao(request)
        if err:
            return err
        from .views_auth import _is_chefe, _user_payload, _usuario_pode_precificar_obj
        from django.contrib.auth import get_user_model

        if not _is_chefe(request):
            return Response(
                {"error": "Apenas o chefe pode listar usuários de precificação."},
                status=status.HTTP_403_FORBIDDEN,
            )
        UserModel = get_user_model()
        out = []
        for u in UserModel.objects.filter(is_active=True).order_by("username"):
            if not _usuario_pode_precificar_obj(u):
                continue
            payload = _user_payload(u)
            if payload:
                out.append({
                    "id": payload["id"],
                    "username": payload["username"],
                    "nome": payload["nome"],
                    "role": payload["role"],
                    "is_chefe": payload["is_chefe"],
                    "is_cliente": payload.get("is_cliente", False),
                })
        return Response(out)


def _requer_chefe_shopee(request):
    try:
        from .views_auth import _is_chefe

        if not _is_chefe(request):
            return Response(
                {"error": "Apenas o chefe pode aceder à integração Shopee."},
                status=status.HTTP_403_FORBIDDEN,
            )
    except Exception:
        return Response(
            {"error": "Apenas o chefe pode aceder à integração Shopee."},
            status=status.HTTP_403_FORBIDDEN,
        )
    return None


def _shopee_loja_payload(obj):
    return {
        "id": obj.id,
        "nome": obj.nome,
        "partner_id": obj.partner_id or "",
        "partner_key_definida": bool((obj.partner_key or "").strip()),
        "redirect_url": obj.redirect_url or "",
        "ambiente": getattr(obj, "ambiente", None) or "producao",
        "shop_id": obj.shop_id or "",
        "merchant_id": getattr(obj, "merchant_id", None) or "",
        "token_expires_at": obj.token_expires_at.isoformat() if getattr(obj, "token_expires_at", None) else None,
        "conectado": bool(obj.conectado),
        "nf_percent": float(getattr(obj, "nf_percent", 0) or 0),
        "imposto_percent": float(getattr(obj, "imposto_percent", 0) or 0),
        "precificacao_id": getattr(obj, "precificacao_id", None),
        "criado_em": obj.criado_em.isoformat() if obj.criado_em else None,
        "atualizado_em": obj.atualizado_em.isoformat() if obj.atualizado_em else None,
    }


def _shopee_loja_pronta_para_oauth(obj):
    """Credenciais do app — Shop ID / tokens vêm depois do OAuth."""
    return bool(
        (obj.nome or "").strip()
        and (obj.partner_id or "").strip()
        and (obj.partner_key or "").strip()
        and (obj.redirect_url or "").strip()
    )


def _shopee_loja_credenciais_completas(obj):
    """Loja autorizada: app + tokens OAuth."""
    return bool(
        _shopee_loja_pronta_para_oauth(obj)
        and (obj.shop_id or "").strip()
        and (obj.access_token or "").strip()
        and (obj.refresh_token or "").strip()
    )


def _parse_shopee_loja_body(body, *, partial=False):
    if not isinstance(body, dict):
        return None, Response({"error": "Corpo inválido."}, status=status.HTTP_400_BAD_REQUEST)
    nome = str(body.get("nome") or "").strip()
    if not nome and not partial:
        return None, Response({"error": "Informe o nome da loja."}, status=status.HTTP_400_BAD_REQUEST)
    data = {}
    if "nome" in body or not partial:
        data["nome"] = nome
    if "partner_id" in body or not partial:
        data["partner_id"] = str(body.get("partner_id") or "").strip()
    if "redirect_url" in body or not partial:
        data["redirect_url"] = str(body.get("redirect_url") or "").strip()
    if "ambiente" in body:
        amb = str(body.get("ambiente") or "").strip().lower()
        if amb in ("sandbox", "test", "teste"):
            data["ambiente"] = "sandbox"
        else:
            data["ambiente"] = "producao"
    partner_key = body.get("partner_key")
    if partner_key is not None:
        data["partner_key"] = str(partner_key).strip()
    # shop_id NÃO é aceito do formulário — vem só do OAuth
    return data, None


def _aplicar_tokens_oauth(loja, token_payload: dict):
    """Persiste shop_id, merchant_id e tokens a partir da resposta get_access_token."""
    from datetime import timedelta
    from django.utils import timezone as dj_tz

    access = str(token_payload.get("access_token") or "").strip()
    refresh = str(token_payload.get("refresh_token") or "").strip()
    if not access or not refresh:
        raise ValueError("Resposta OAuth sem access_token/refresh_token.")

    shop_id = token_payload.get("shop_id")
    if shop_id is None:
        shop_list = token_payload.get("shop_id_list") or []
        if isinstance(shop_list, list) and shop_list:
            shop_id = shop_list[0]
    merchant_id = token_payload.get("merchant_id")
    if merchant_id is None:
        m_list = token_payload.get("merchant_id_list") or []
        if isinstance(m_list, list) and m_list:
            merchant_id = m_list[0]

    expire_in = token_payload.get("expire_in") or token_payload.get("expires_in") or 14400
    try:
        expire_in = int(expire_in)
    except (TypeError, ValueError):
        expire_in = 14400

    loja.access_token = access
    loja.refresh_token = refresh
    loja.token_expires_at = dj_tz.now() + timedelta(seconds=max(60, expire_in - 60))
    if shop_id is not None and str(shop_id).strip():
        loja.shop_id = str(shop_id).strip()
    if merchant_id is not None and str(merchant_id).strip():
        loja.merchant_id = str(merchant_id).strip()
    loja.conectado = _shopee_loja_credenciais_completas(loja)
    loja.save()
    return loja


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeLojaListCreate(APIView):
    """Lista e cadastra lojas Shopee (múltiplas lojas por conta)."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        qs = ShopeeLoja.objects.all().order_by("nome", "id")
        return Response([_shopee_loja_payload(loja) for loja in qs])

    def post(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        data, err_resp = _parse_shopee_loja_body(request.data)
        if err_resp:
            return err_resp
        partner_key = data.pop("partner_key", "")
        if "ambiente" not in data:
            data["ambiente"] = "producao"
        obj = ShopeeLoja.objects.create(**data, partner_key=partner_key)
        obj.conectado = False
        obj.save(update_fields=["conectado"])
        _api_log(request, "Criar", "ShopeeLoja", f"Loja Shopee: {obj.nome}")
        return Response(_shopee_loja_payload(obj), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeLojaDetail(APIView):
    """Edita ou remove uma loja Shopee."""

    def get_object(self, pk):
        return ShopeeLoja.objects.get(pk=pk)

    def patch(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        try:
            obj = self.get_object(pk)
        except ShopeeLoja.DoesNotExist:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        data, err_resp = _parse_shopee_loja_body(request.data, partial=True)
        if err_resp:
            return err_resp
        partner_key = data.pop("partner_key", None)
        for field, value in data.items():
            setattr(obj, field, value)
        if partner_key is not None and partner_key != "":
            obj.partner_key = partner_key
        # Reavaliar conexão (tokens podem continuar válidos)
        obj.conectado = _shopee_loja_credenciais_completas(obj)
        obj.save()
        _api_log(request, "Editar", "ShopeeLoja", f"Loja Shopee ID {pk}: {obj.nome}")
        return Response(_shopee_loja_payload(obj))

    def delete(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        try:
            obj = self.get_object(pk)
        except ShopeeLoja.DoesNotExist:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        nome = obj.nome
        obj.delete()
        _api_log(request, "Excluir", "ShopeeLoja", f"Loja Shopee excluída: {nome} (ID {pk})")
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeOAuthStart(APIView):
    """Gera URL OAuth assinada para autorizar a loja na Shopee.

    Sempre devolve JSON com auth_url. O front (com Token) deve ler e
    redirecionar o browser para auth_url — NÃO abrir este endpoint no browser.
    """

    def get(self, request, pk):
        return self._start(request, pk)

    def post(self, request, pk):
        return self._start(request, pk)

    def _start(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        try:
            loja = ShopeeLoja.objects.get(pk=pk)
        except ShopeeLoja.DoesNotExist:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        if not _shopee_loja_pronta_para_oauth(loja):
            return Response(
                {
                    "error": "Preencha Nome, Partner ID, Partner Key e Redirect URL antes de conectar.",
                    "code": "credenciais_incompletas",
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        from .shopee_client import build_auth_partner_url

        redirect = (loja.redirect_url or "").strip()
        # Em local (Vite), o callback deve ser o da API Django, não a página React
        if "loja_id=" not in redirect:
            sep = "&" if "?" in redirect else "?"
            redirect_with_state = f"{redirect}{sep}loja_id={loja.id}"
        else:
            redirect_with_state = redirect
        try:
            url = build_auth_partner_url(
                partner_id=loja.partner_id,
                partner_key=loja.partner_key,
                redirect_url=redirect_with_state,
                ambiente=loja.ambiente or "producao",
            )
        except (ValueError, TypeError) as e:
            return Response({"error": f"Partner ID inválido: {e}"}, status=status.HTTP_400_BAD_REQUEST)
        if not url.startswith("https://"):
            return Response(
                {"error": "Falha ao montar URL OAuth da Shopee."},
                status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            )
        ambiente_efetivo = loja.ambiente or "producao"
        _api_log(request, "OAuth", "ShopeeLoja", f"Início OAuth loja {loja.nome} (ID {loja.id}) ambiente={ambiente_efetivo}")
        return Response(
            {
                "auth_url": url,
                "loja_id": loja.id,
                "ambiente": ambiente_efetivo,
                "aviso_sandbox": ambiente_efetivo == "sandbox",
            }
        )


def _shopee_frontend_base(request) -> str:
    """Base do front após OAuth (Vite em dev, mesmo host em produção)."""
    env_front = (os.environ.get("FRONTEND_URL") or os.environ.get("SHOPEE_FRONTEND_URL") or "").strip()
    if env_front:
        return env_front.rstrip("/")
    # Se o callback veio pelo proxy Vite, o Referer costuma ser localhost:5173
    referer = (request.META.get("HTTP_REFERER") or "").strip()
    if referer:
        try:
            from urllib.parse import urlparse

            p = urlparse(referer)
            if p.scheme and p.netloc:
                return f"{p.scheme}://{p.netloc}"
        except Exception:
            pass
    # Fallback: origem da redirect_url da loja (sem path)
    return ""


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeOAuthCallback(APIView):
    """Recebe code + shop_id da Shopee e troca por access_token."""

    def get(self, request):
        return self._handle(request)

    def post(self, request):
        return self._handle(request)

    def _front_redirect(self, request, path_qs: str, loja=None):
        from django.shortcuts import redirect as django_redirect

        base = _shopee_frontend_base(request)
        if not base and loja and (loja.redirect_url or "").strip():
            try:
                from urllib.parse import urlparse

                p = urlparse(loja.redirect_url.strip())
                # Se callback é :8000/api/..., em dev o front é :5173
                if p.port == 8000 or (p.hostname in ("127.0.0.1", "localhost") and "/api/" in (p.path or "")):
                    base = f"{p.scheme}://{p.hostname}:5173"
                elif p.scheme and p.netloc:
                    base = f"{p.scheme}://{p.netloc}"
            except Exception:
                base = ""
        if not base:
            base = ""
        return django_redirect(f"{base}{path_qs}" if base else path_qs)

    def _handle(self, request):
        from .shopee_client import ShopeeApiError, exchange_code_for_token

        params = request.query_params if hasattr(request, "query_params") else request.GET
        code = (params.get("code") or "").strip()
        shop_id = (params.get("shop_id") or "").strip()
        main_account_id = (params.get("main_account_id") or "").strip()
        loja_id = (params.get("loja_id") or "").strip()

        front_ok = "/?tab=shopee&oauth=ok"
        front_err = "/?tab=shopee&oauth=erro"

        if not code:
            return self._front_redirect(request, f"{front_err}&msg=code_ausente")

        loja = None
        if loja_id:
            loja = ShopeeLoja.objects.filter(pk=loja_id).first()
        if loja is None and shop_id:
            loja = ShopeeLoja.objects.filter(shop_id=shop_id).first()
        if loja is None:
            candidatas = [
                l
                for l in ShopeeLoja.objects.all()
                if _shopee_loja_pronta_para_oauth(l) and not (l.access_token or "").strip()
            ]
            if len(candidatas) == 1:
                loja = candidatas[0]
        if loja is None:
            return self._front_redirect(request, f"{front_err}&msg=loja_nao_encontrada")

        try:
            payload = exchange_code_for_token(
                partner_id=loja.partner_id,
                partner_key=loja.partner_key,
                code=code,
                shop_id=shop_id or None,
                main_account_id=main_account_id or None,
                ambiente=loja.ambiente or "producao",
            )
            if shop_id and not payload.get("shop_id") and not payload.get("shop_id_list"):
                payload["shop_id"] = shop_id
            _aplicar_tokens_oauth(loja, payload)
        except (ShopeeApiError, ValueError) as e:
            _api_log(request, "OAuth", "ShopeeLoja", f"Falha OAuth loja {loja.id}: {e}")
            return self._front_redirect(
                request,
                f"{front_err}&msg={urllib.parse.quote(str(e)[:120])}",
                loja=loja,
            )

        _api_log(
            request,
            "OAuth",
            "ShopeeLoja",
            f"Loja {loja.nome} autorizada — shop_id={loja.shop_id}",
        )
        return self._front_redirect(request, f"{front_ok}&loja_id={loja.id}", loja=loja)


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeIntegracaoStatus(APIView):
    """Estado da conexão com a Shopee Open Platform."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        lojas = list(ShopeeLoja.objects.all().order_by("nome", "id"))
        lojas_payload = [_shopee_loja_payload(loja) for loja in lojas]
        conectadas = sum(1 for loja in lojas if loja.conectado)
        alguma_conectada = conectadas > 0
        so_sandbox = bool(lojas) and all((loja.ambiente or "producao") == "sandbox" for loja in lojas)
        if not lojas:
            mensagem = "Nenhuma loja cadastrada. Adicione uma loja e clique em Conectar Loja."
            proximos_passos = [
                "Informar Nome, Partner ID, Partner Key e Redirect URL (ambiente Produção)",
                "Usar Partner ID / Key de Produção do app (não os de teste)",
                "Clicar em Conectar Loja para autorizar a loja real na Shopee",
            ]
        elif alguma_conectada:
            mensagem = f"{conectadas} de {len(lojas)} loja(s) autorizada(s) via OAuth."
            proximos_passos = [
                "Sincronizar pedidos da loja autorizada",
                "Cruzar itens com custo dos produtos cadastrados",
            ]
        else:
            mensagem = f"{len(lojas)} loja(s) cadastrada(s). Clique em Conectar Loja para autorizar."
            proximos_passos = [
                "Conectar Loja → autorizar na Shopee → tokens salvos automaticamente",
                "Confirme que o ambiente está em Produção e as chaves são as de produção",
            ]
        return Response(
            {
                "conectado": alguma_conectada,
                "modo": "sandbox" if so_sandbox else "producao",
                "mensagem": mensagem,
                "shop_id": lojas[0].shop_id if len(lojas) == 1 else None,
                "lojas": lojas_payload,
                "total_lojas": len(lojas),
                "lojas_conectadas": conectadas,
                "proximos_passos": proximos_passos,
            }
        )


def _shopee_parse_periodo(params):
    """Converte periodo/data_inicio/data_fim (datas no fuso de Brasília)."""
    from datetime import timedelta as _td
    from .shopee_sync import hoje_br

    periodo = (params.get("periodo") or "dia").strip().lower()
    hoje = hoje_br()
    if periodo == "mes":
        return periodo, hoje.replace(day=1), hoje
    if periodo == "mes_passado":
        fim = hoje.replace(day=1) - _td(days=1)
        return periodo, fim.replace(day=1), fim
    if periodo == "7dias":
        return periodo, hoje - _td(days=6), hoje
    if periodo == "semana":
        return periodo, hoje - _td(days=hoje.weekday()), hoje
    if periodo == "semana_passada":
        ini = hoje - _td(days=hoje.weekday() + 7)
        return periodo, ini, ini + _td(days=6)
    if periodo == "30dias":
        return periodo, hoje - _td(days=29), hoje
    if periodo == "intervalo":
        try:
            ini = date.fromisoformat(str(params.get("data_inicio") or "")[:10])
            fim = date.fromisoformat(str(params.get("data_fim") or "")[:10])
        except ValueError:
            return "dia", hoje, hoje
        if fim < ini:
            ini, fim = fim, ini
        return periodo, ini, fim
    return "dia", hoje, hoje


def _shopee_loja_da_request(request, pk=None):
    """Loja pelo pk da URL, ?loja_id= ou a primeira autorizada."""
    loja_id = pk or request.query_params.get("loja_id") or (
        request.data.get("loja_id") if isinstance(getattr(request, "data", None), dict) else None
    )
    if loja_id:
        return ShopeeLoja.objects.filter(pk=loja_id).first()
    return ShopeeLoja.objects.filter(conectado=True).order_by("nome", "id").first()


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeResumoLucro(APIView):
    """Resumo de lucro calculado a partir dos pedidos sincronizados da loja."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        periodo, ini, fim = _shopee_parse_periodo(request.query_params)
        base = {
            "periodo": periodo,
            "data_inicio": ini.isoformat(),
            "data_fim": fim.isoformat(),
        }
        loja = _shopee_loja_da_request(request)
        if loja is None:
            return Response(
                {
                    **base,
                    "receita_bruta": 0.0,
                    "comissao_shopee": 0.0,
                    "taxas_logistica": 0.0,
                    "repasse": 0.0,
                    "custo_produtos": 0.0,
                    "lucro_liquido": 0.0,
                    "pedidos": 0,
                    "itens_vendidos": 0,
                    "pedidos_sem_repasse": 0,
                    "pedidos_sem_custo": 0,
                    "pedidos_cancelados": 0,
                    "por_dia": [],
                    "ultima_sincronizacao": None,
                    "fonte": "placeholder",
                }
            )
        from .shopee_sync import resumo_lucro

        return Response({**base, **resumo_lucro(loja, ini, fim), "loja_id": loja.id, "fonte": "api"})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeSincronizar(APIView):
    """Importa pedidos + repasses da Shopee para o período (máx. 31 dias por chamada)."""

    def post(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        body = request.data if isinstance(request.data, dict) else {}
        periodo, ini, fim = _shopee_parse_periodo({**request.query_params.dict(), **body})
        if (fim - ini).days > 31:
            return Response(
                {"error": "Sincronize no máximo 31 dias por vez."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        from .shopee_client import ShopeeApiError
        from .shopee_sync import sincronizar_pedidos

        try:
            resultado = sincronizar_pedidos(loja, ini, fim)
        except ShopeeApiError as e:
            _api_log(request, "Sincronizar", "ShopeeLoja", f"Falha sync loja {loja.id}: {e}")
            detalhe = (e.payload or {}).get("error") or ""
            return Response(
                {"error": f"Shopee: {e}", "code": detalhe},
                status=status.HTTP_502_BAD_GATEWAY,
            )
        _api_log(
            request,
            "Sincronizar",
            "ShopeeLoja",
            f"Loja {loja.nome}: {ini.isoformat()} a {fim.isoformat()} — {resultado.get('pedidos_encontrados', 0)} pedidos",
        )
        return Response(
            {**resultado, "data_inicio": ini.isoformat(), "data_fim": fim.isoformat(), "loja_id": loja.id}
        )


@method_decorator(csrf_exempt, name="dispatch")
class ShopeePedidosList(APIView):
    """Pedidos sincronizados da loja no período, com taxas, custo e lucro."""

    def get(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        _periodo, ini, fim = _shopee_parse_periodo(request.query_params)
        st = (request.query_params.get("status") or "").strip().upper()
        from .shopee_sync import pedidos_periodo

        return Response(pedidos_periodo(loja, ini, fim, st))


def _shopee_lojas_alvo(request):
    """?loja_id= → [loja]; sem parâmetro → todas as lojas."""
    loja_id = request.query_params.get("loja_id") or (
        request.data.get("loja_id") if isinstance(getattr(request, "data", None), dict) else None
    )
    if loja_id:
        return list(ShopeeLoja.objects.filter(pk=loja_id))
    return list(ShopeeLoja.objects.all())


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeVinculosList(APIView):
    """Variações vendidas da loja, com custo (origem) e materiais por kit."""

    def get(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_custos import qs_vinculos, vinculo_payload

        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        lista = [vinculo_payload(v) for v in qs_vinculos([loja])]
        if request.query_params.get("periodo"):
            # Resultado no período: kits, valor que voltou para a carteira e lucro
            from .shopee_sync import resultado_variacoes

            _p, ini, fim = _shopee_parse_periodo(request.query_params)
            res = resultado_variacoes(loja, ini, fim)
            for item in lista:
                r = res.get((item["item_id"], item["model_id"] or "0"))
                item["resultado"] = (
                    {
                        "kits": r["kits"],
                        "pedidos": r["pedidos"],
                        "receita": float(r["receita"]),
                        "repasse": float(r["repasse"]),
                        "imposto": float(r["imposto"]),
                        "gasto_total": float(r["gasto_total"]) if r["gasto_total"] is not None else None,
                        "lucro": float(r["lucro"]) if r["lucro"] is not None else None,
                        "estimado": r["estimado"],
                        "kits_salvos": r["kits_salvos"],
                    }
                    if r
                    else None
                )
        return Response(lista)


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeVinculoDetail(APIView):
    """Edita custo (manual / precificação / materiais), materiais por kit e produto ligado."""

    def patch(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .models import ShopeeVinculoMaterial, ShopeeVinculoProduto
        from .shopee_custos import qs_vinculos, vinculo_payload

        v = ShopeeVinculoProduto.objects.filter(pk=pk).first()
        if v is None:
            return Response({"error": "Variação não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        body = request.data if isinstance(request.data, dict) else {}
        from .shopee_sync import congelar_semanas_fechadas

        congelar_semanas_fechadas(v.loja)  # o gasto novo só vale da semana atual em diante

        if "produto_id" in body:
            pid = body.get("produto_id")
            if pid in (None, "", 0, "0"):
                v.produto = None
            else:
                prod = Produto.objects.filter(pk=pid).first()
                if prod is None:
                    return Response({"error": "Produto não encontrado."}, status=status.HTTP_400_BAD_REQUEST)
                v.produto = prod
        if "quantidade_por_venda" in body:
            q = _parse_money_br(body.get("quantidade_por_venda"), Decimal("1"))
            if q <= 0:
                return Response({"error": "Quantidade deve ser maior que zero."}, status=status.HTTP_400_BAD_REQUEST)
            v.quantidade_por_venda = q

        if "materiais" in body:
            linhas = body.get("materiais") or []
            if not isinstance(linhas, list):
                return Response({"error": "materiais deve ser uma lista."}, status=status.HTTP_400_BAD_REQUEST)
            novas = []
            for ln in linhas:
                if not isinstance(ln, dict):
                    continue
                mat = Produto.objects.filter(pk=ln.get("material_id")).first()
                if mat is None:
                    return Response({"error": "Material não encontrado."}, status=status.HTTP_400_BAD_REQUEST)
                q = _parse_money_br(ln.get("quantidade"), Decimal("0"))
                if q <= 0:
                    return Response(
                        {"error": f"Quantidade de {mat.nome} deve ser maior que zero."},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                novas.append(ShopeeVinculoMaterial(vinculo=v, material=mat, quantidade=q, principal=bool(ln.get("principal"))))
            ShopeeVinculoMaterial.objects.filter(vinculo=v).delete()
            ShopeeVinculoMaterial.objects.bulk_create(novas)

        if "custo_origem" in body:
            origem = str(body.get("custo_origem") or "").strip()
            validas = {c for c, _ in ShopeeVinculoProduto.ORIGEM_CHOICES} | {""}
            if origem not in validas:
                return Response({"error": "Origem de custo inválida."}, status=status.HTTP_400_BAD_REQUEST)
            v.custo_origem = origem
            if origem == ShopeeVinculoProduto.ORIGEM_MANUAL:
                v.custo_referencia = "Manual"
            elif origem == ShopeeVinculoProduto.ORIGEM_COMPOSICAO:
                v.custo_referencia = "Materiais do kit"
            elif origem == "":
                v.custo_unitario = None
                v.custo_referencia = ""
        if isinstance(body.get("precificacao_linha"), dict):
            # Custo vindo de uma linha escolhida da planilha de precificação
            from .shopee_custos import aplicar_linha_precificacao

            pl = body["precificacao_linha"]
            plan = PrecificacaoShopee.objects.filter(pk=pl.get("precificacao_id")).first()
            if plan is None:
                return Response({"error": "Planilha não encontrada."}, status=status.HTTP_404_NOT_FOUND)
            try:
                aplicar_linha_precificacao(v, plan, int(pl.get("indice")))
            except (TypeError, ValueError) as e:
                return Response({"error": str(e) or "Linha inválida."}, status=status.HTTP_400_BAD_REQUEST)
            body = {k: x for k, x in body.items() if k not in ("custo_unitario", "custo_origem")}
        if "custo_unitario" in body:
            raw = body.get("custo_unitario")
            if raw in (None, ""):
                v.custo_unitario = None
            else:
                c = _parse_money_br(raw, Decimal("-1"))
                if c < 0:
                    return Response({"error": "Custo inválido."}, status=status.HTTP_400_BAD_REQUEST)
                v.custo_unitario = c
                if "custo_origem" not in body:
                    v.custo_origem = ShopeeVinculoProduto.ORIGEM_MANUAL
                    v.custo_referencia = "Manual"
        v.save()
        _api_log(request, "Editar", "ShopeeVinculoProduto", f"Custo/materiais: {v.item_nome} / {v.model_nome}")
        v = qs_vinculos([v.loja]).get(pk=v.pk)
        return Response(vinculo_payload(v))


@method_decorator(csrf_exempt, name="dispatch")
class ShopeePrecificacoesList(APIView):
    """Planilhas de precificação disponíveis para importar custos (todas, para o chefe)."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        out = []
        for p in PrecificacaoShopee.objects.select_related("usuario").order_by("-atualizado_em"):
            out.append(
                {
                    "id": p.id,
                    "nome": p.nome,
                    "mes_referencia": p.mes_referencia,
                    "linhas": len(p.linhas or []),
                    "usuario": p.usuario.get_username() if p.usuario_id else "",
                    "nf_percent": p.nf_percent,
                    "imposto_percent": p.imposto_percent,
                    "atualizado_em": p.atualizado_em.isoformat() if p.atualizado_em else None,
                }
            )
        return Response(out)


@method_decorator(csrf_exempt, name="dispatch")
class ShopeePrecificacaoLinhas(APIView):
    """Linhas de uma planilha com o custo do kit; ?vinculo_id= devolve também a linha sugerida."""

    def get(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .models import ShopeeVinculoProduto
        from .shopee_custos import linhas_precificacao

        plan = PrecificacaoShopee.objects.filter(pk=pk).first()
        if plan is None:
            return Response({"error": "Planilha não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        v = ShopeeVinculoProduto.objects.filter(pk=request.query_params.get("vinculo_id") or 0).first()
        return Response({"id": plan.id, "nome": plan.nome, **linhas_precificacao(plan, v)})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeExtratoTaxas(APIView):
    """Todas as taxas da Shopee descontadas no período, uma a uma, até o valor que volta."""

    def get(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_sync import extrato_periodo

        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        _p, ini, fim = _shopee_parse_periodo(request.query_params)
        return Response({**extrato_periodo(loja, ini, fim), "data_inicio": ini.isoformat(), "data_fim": fim.isoformat()})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeConferenciaPrecificacao(APIView):
    """Precificação × repasse real da Shopee no período (?periodo=…&precificacao_id=)."""

    def get(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_custos import conferencia_precificacao
        from .shopee_sync import STATUS_IGNORADOS_LUCRO, _qs_periodo

        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        plan = PrecificacaoShopee.objects.filter(
            pk=request.query_params.get("precificacao_id") or loja.precificacao_id or 0
        ).first()
        if plan is None:
            return Response({"error": "Escolha a planilha de precificação."}, status=status.HTTP_400_BAD_REQUEST)
        _p, ini, fim = _shopee_parse_periodo(request.query_params)
        pedidos = _qs_periodo(loja, ini, fim).exclude(status__in=STATUS_IGNORADOS_LUCRO)
        return Response({**conferencia_precificacao(loja, plan, pedidos), "data_inicio": ini.isoformat(), "data_fim": fim.isoformat()})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeCustosImportar(APIView):
    """GET: prévia dos custos da planilha por variação. POST: aplica."""

    def _base(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return None, None, err
        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return None, None, Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        src = request.query_params if request.method == "GET" else (request.data if isinstance(request.data, dict) else {})
        pid = src.get("precificacao_id") or loja.precificacao_id
        prec = PrecificacaoShopee.objects.filter(pk=pid).first() if pid else None
        if prec is None:
            return None, None, Response({"error": "Escolha a planilha de precificação."}, status=status.HTTP_400_BAD_REQUEST)
        return loja, prec, None

    def get(self, request, pk):
        loja, prec, err = self._base(request, pk)
        if err:
            return err
        from .shopee_custos import previa_importacao

        return Response(
            {
                "precificacao": {"id": prec.id, "nome": prec.nome, "nf_percent": prec.nf_percent, "imposto_percent": prec.imposto_percent},
                "linhas": previa_importacao(loja, prec),
            }
        )

    def post(self, request, pk):
        loja, prec, err = self._base(request, pk)
        if err:
            return err
        from .shopee_custos import importar_precificacao

        body = request.data if isinstance(request.data, dict) else {}
        ids = body.get("ids")
        ids = [int(i) for i in ids if str(i).isdigit()] if isinstance(ids, list) else None
        res = importar_precificacao(loja, prec, somente_sem_custo=bool(body.get("somente_sem_custo")), ids=ids)
        _api_log(request, "Importar", "ShopeeVinculoProduto", f"Custos da precificação '{prec.nome}' → loja {loja.nome}: {res['atualizados']}")
        return Response({**res, "loja": _shopee_loja_payload(loja)})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeCustosRefazer(APIView):
    """Refaz o lucro de um período fechado com os gastos de hoje (apaga o gasto salvo)."""

    def post(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        from .shopee_sync import reabrir_custos

        body = request.data if isinstance(request.data, dict) else {}
        _p, ini, fim = _shopee_parse_periodo(body)
        n = reabrir_custos(loja, ini, fim)
        _api_log(request, "Editar", "ShopeePedido", f"Gastos refeitos {ini}–{fim} loja {loja.nome}: {n} pedidos")
        return Response({"pedidos": n, "data_inicio": ini.isoformat(), "data_fim": fim.isoformat()})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeLojaImposto(APIView):
    """Imposto da loja: receita × nf% × imposto%."""

    def patch(self, request, pk):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        loja = ShopeeLoja.objects.filter(pk=pk).first()
        if loja is None:
            return Response({"error": "Loja não encontrada."}, status=status.HTTP_404_NOT_FOUND)
        body = request.data if isinstance(request.data, dict) else {}
        from .shopee_sync import congelar_semanas_fechadas

        congelar_semanas_fechadas(loja)
        for campo in ("nf_percent", "imposto_percent"):
            if campo in body:
                val = _parse_money_br(body.get(campo), Decimal("-1"))
                if val < 0 or val > 100:
                    return Response({"error": "Percentual deve estar entre 0 e 100."}, status=status.HTTP_400_BAD_REQUEST)
                setattr(loja, campo, val)
        loja.save(update_fields=["nf_percent", "imposto_percent", "atualizado_em"])
        _api_log(request, "Editar", "ShopeeLoja", f"Imposto loja {loja.nome}: NF {loja.nf_percent}% × {loja.imposto_percent}%")
        return Response(_shopee_loja_payload(loja))


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeMateriaisGrupos(APIView):
    """GET: grupos família+cor com material atual e sugestão. POST: aplica material ao grupo."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_custos import grupos_materiais

        return Response(grupos_materiais(_shopee_lojas_alvo(request)))

    def post(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_custos import aplicar_material_grupo

        body = request.data if isinstance(request.data, dict) else {}
        grupo = str(body.get("grupo") or "").strip()
        mat = Produto.objects.filter(pk=body.get("material_id")).first()
        if not grupo or mat is None:
            return Response({"error": "Informe o grupo e o material."}, status=status.HTTP_400_BAD_REQUEST)
        n = aplicar_material_grupo(_shopee_lojas_alvo(request), grupo, mat)
        _api_log(request, "Editar", "ShopeeVinculoMaterial", f"Grupo {grupo} → {mat.nome} ({n} variações)")
        return Response({"atualizadas": n})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeMateriaisConsumo(APIView):
    """Material que saiu no período (padrão: semana atual, seg–dom)."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_sync import hoje_br, materiais_dia_envio, materiais_periodo, semana_br

        if request.query_params.get("dia") is not None:
            # Pedidos pagos e confirmados que saem neste dia
            try:
                dia = date.fromisoformat(str(request.query_params.get("dia"))[:10])
            except ValueError:
                dia = hoje_br()
            lojas = _shopee_lojas_alvo(request)
            return Response({**materiais_dia_envio(lojas, dia), "lojas": [l.id for l in lojas]})

        try:
            ini = date.fromisoformat(str(request.query_params.get("data_inicio") or "")[:10])
            fim = date.fromisoformat(str(request.query_params.get("data_fim") or "")[:10])
        except ValueError:
            ini, fim = semana_br(hoje_br())
        if fim < ini:
            ini, fim = fim, ini
        lojas = _shopee_lojas_alvo(request)
        out = materiais_periodo(lojas, ini, fim)
        return Response({**out, "data_inicio": ini.isoformat(), "data_fim": fim.isoformat(), "lojas": [l.id for l in lojas]})


@method_decorator(csrf_exempt, name="dispatch")
class ShopeeResumoLojas(APIView):
    """Lucro real (com Ads e imposto) de cada loja no período."""

    def get(self, request):
        err = _requer_chefe_shopee(request)
        if err:
            return err
        from .shopee_sync import resumo_lucro

        periodo, ini, fim = _shopee_parse_periodo(request.query_params)
        out = []
        for loja in ShopeeLoja.objects.all().order_by("nome", "id"):
            out.append({"loja_id": loja.id, "nome": loja.nome, "conectado": loja.conectado, **resumo_lucro(loja, ini, fim)})
        return Response({"periodo": periodo, "data_inicio": ini.isoformat(), "data_fim": fim.isoformat(), "lojas": out})


def _data_ordem_iso(ordem: OrdemCompra):
    dc = getattr(ordem, 'data_compra', None)
    if not dc:
        return None
    if getattr(dc, 'date', None):
        try:
            return dc.date().isoformat()
        except Exception:
            pass
    return str(dc)[:10]


def _parse_money_br(raw, default=Decimal('0')):
    if raw is None or raw == '':
        return default
    try:
        return Decimal(str(raw).replace(',', '.').strip() or '0')
    except (InvalidOperation, ValueError, TypeError):
        return default


def _peca_terceirizada_payload(p: PecaTerceirizada) -> dict:
    qtd_env = int(p.quantidade or 0)
    qtd_ret = int(p.quantidade_retornada or 0)
    qtd_la = max(0, qtd_env - qtd_ret)
    unit_mo = Decimal(str(p.valor_mao_obra or 0))
    # valor_mao_obra é unitário; totais = unitário × quantidade
    total_mo_enviada = float(unit_mo * qtd_env)
    total_mo_retornada = float(unit_mo * qtd_ret)
    total_mo_pendente = float(unit_mo * qtd_la)
    efetivo = p.produto_efetivo
    efetivo_id = efetivo.id if efetivo is not None else None
    efetivo_nome = efetivo.nome if efetivo is not None else ''
    cat = getattr(efetivo, 'categoria', None) if efetivo is not None else None
    base = {
        'id': p.id,
        'quantidade': qtd_env,
        'quantidade_retornada': qtd_ret,
        'quantidade_no_terceiro': qtd_la,
        'valor_mao_obra': float(unit_mo),
        'valor_mao_obra_unitario': float(unit_mo),
        'total_mao_obra': total_mo_enviada,
        'total_mao_obra_enviada': total_mo_enviada,
        'total_mao_obra_retornada': total_mo_retornada,
        'total_mao_obra_pendente': total_mo_pendente,
        'terceiro_id': p.terceiro_id,
        'terceiro_nome': p.nome_terceiro_display,
        'status': p.status,
        'status_label': p.get_status_display(),
        'data_envio': p.data_envio.isoformat() if p.data_envio else None,
        'data_retorno': p.data_retorno.isoformat() if p.data_retorno else None,
        'observacao': p.observacao or '',
        'produto_id': efetivo_id,
        'produto_nome': efetivo_nome,
        'produto_alterado': bool(p.produto_id),
        'categoria_id': cat.id if cat is not None else None,
        'categoria_nome': (cat.nome or '').strip() if cat is not None else '',
    }
    item = p.compra_produto
    if item is None:
        iv = p.item_venda
        venda = iv.venda if iv else None
        original_id = iv.produto_id if iv else None
        original_nome = iv.produto.nome if iv and iv.produto_id else ''
        return {
            **base,
            'compra_produto_id': None,
            'compra_id': None,
            'numero_venda_fornecedor': '',
            'fornecedor_compra_id': None,
            'fornecedor_compra_nome': '',
            'produto_original_id': original_id,
            'produto_original_nome': original_nome,
            'quantidade_item': iv.quantidade if iv else 0,
            'compra_data': None,
            'venda_id_legado': venda.id if venda else None,
            'cliente_nome': venda.cliente.nome if venda and venda.cliente_id else '',
        }

    ordem = item.ordem
    return {
        **base,
        'compra_produto_id': item.id,
        'compra_id': ordem.id if ordem else None,
        'numero_venda_fornecedor': (ordem.numero_venda_fornecedor or '') if ordem else '',
        'fornecedor_compra_id': item.fornecedor_id,
        'fornecedor_compra_nome': item.fornecedor.nome if item.fornecedor_id else '',
        'produto_original_id': item.produto_id,
        'produto_original_nome': item.produto.nome if item.produto_id else '',
        'quantidade_item': item.quantidade,
        'compra_data': _data_ordem_iso(ordem) if ordem else None,
        'venda_id_legado': None,
        'cliente_nome': '',
    }


def _qtd_ainda_no_terceiro_item(item: CompraProduto) -> int:
    total = 0
    for t in item.terceirizacoes.all():
        total += max(0, int(t.quantidade or 0) - int(t.quantidade_retornada or 0))
    return total


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoControle(APIView):
    """Lista peças terceirizadas. status=no_terceiro | retornada | todos."""

    def get(self, request):
        status_filtro = (request.GET.get('status') or 'no_terceiro').strip()
        terceiro_id = request.GET.get('terceiro_id')
        qs = (
            PecaTerceirizada.objects
            .select_related(
                'produto',
                'produto__categoria',
                'compra_produto__produto',
                'compra_produto__produto__categoria',
                'compra_produto__fornecedor',
                'compra_produto__ordem__fornecedor',
                'item_venda__produto',
                'item_venda__produto__categoria',
                'item_venda__venda__cliente',
                'terceiro',
            )
            .filter(compra_produto__isnull=False)
            .order_by('-data_envio', '-id')
        )
        if terceiro_id:
            qs = qs.filter(terceiro_id=terceiro_id)
        qs = qs.filter(
            Q(compra_produto__ordem__isnull=True) | Q(compra_produto__ordem__cancelada=False)
        )
        if status_filtro == 'retornada':
            qs = qs.filter(status=PecaTerceirizada.STATUS_RETORNADA)
            return Response([_peca_terceirizada_payload(p) for p in qs])
        if status_filtro == 'no_terceiro':
            return Response([
                _peca_terceirizada_payload(p)
                for p in qs
                if p.quantidade_no_terceiro > 0
            ])
        return Response([_peca_terceirizada_payload(p) for p in qs])


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoTerceiroDetalhe(APIView):
    """Painel do terceiro: romaneios vinculados, o que está lá e o que já trouxe."""

    def get(self, request, terceiro_id):
        try:
            terceiro = Fornecedor.objects.get(pk=terceiro_id)
        except Fornecedor.DoesNotExist:
            return Response({'error': 'Terceiro não encontrado.'}, status=status.HTTP_404_NOT_FOUND)

        pecas = list(
            PecaTerceirizada.objects
            .filter(terceiro_id=terceiro_id, compra_produto__isnull=False)
            .select_related(
                'produto',
                'produto__categoria',
                'compra_produto__produto',
                'compra_produto__produto__categoria',
                'compra_produto__fornecedor',
                'compra_produto__ordem__fornecedor',
                'terceiro',
            )
            .order_by('-data_envio', '-id')
        )
        pecas = [
            p for p in pecas
            if p.compra_produto.ordem_id is None or not p.compra_produto.ordem.cancelada
        ]

        por_compra = {}
        total_la = 0
        total_trazida = 0
        total_enviada = 0
        total_mo_enviada = Decimal('0')
        total_mo_retornada = Decimal('0')
        total_mo_pendente = Decimal('0')
        for p in pecas:
            ordem = p.compra_produto.ordem
            cid = ordem.id if ordem else 0
            if cid not in por_compra:
                por_compra[cid] = {
                    'compra_id': cid or None,
                    'numero_venda_fornecedor': (ordem.numero_venda_fornecedor or '') if ordem else '',
                    'fornecedor_compra_nome': (
                        ordem.fornecedor.nome if ordem and ordem.fornecedor_id else (
                            p.compra_produto.fornecedor.nome if p.compra_produto.fornecedor_id else ''
                        )
                    ),
                    'compra_data': _data_ordem_iso(ordem) if ordem else None,
                    'pecas': [],
                    'qtd_enviada': 0,
                    'qtd_no_terceiro': 0,
                    'qtd_retornada': 0,
                    'valor_mao_obra': 0.0,
                    'total_mao_obra': 0.0,
                    'total_mao_obra_enviada': 0.0,
                    'total_mao_obra_retornada': 0.0,
                    'total_mao_obra_pendente': 0.0,
                    'concluido': False,
                }
            payload = _peca_terceirizada_payload(p)
            por_compra[cid]['pecas'].append(payload)
            por_compra[cid]['qtd_enviada'] += payload['quantidade']
            por_compra[cid]['qtd_no_terceiro'] += payload['quantidade_no_terceiro']
            por_compra[cid]['qtd_retornada'] += payload['quantidade_retornada']
            por_compra[cid]['total_mao_obra_enviada'] += payload['total_mao_obra_enviada']
            por_compra[cid]['total_mao_obra_retornada'] += payload['total_mao_obra_retornada']
            por_compra[cid]['total_mao_obra_pendente'] += payload['total_mao_obra_pendente']
            total_enviada += payload['quantidade']
            total_la += payload['quantidade_no_terceiro']
            total_trazida += payload['quantidade_retornada']
            total_mo_enviada += Decimal(str(payload['total_mao_obra_enviada']))
            total_mo_retornada += Decimal(str(payload['total_mao_obra_retornada']))
            total_mo_pendente += Decimal(str(payload['total_mao_obra_pendente']))

        for g in por_compra.values():
            g['concluido'] = g['qtd_enviada'] > 0 and g['qtd_no_terceiro'] <= 0
            g['total_mao_obra_enviada'] = round(float(g['total_mao_obra_enviada']), 2)
            g['total_mao_obra_retornada'] = round(float(g['total_mao_obra_retornada']), 2)
            g['total_mao_obra_pendente'] = round(float(g['total_mao_obra_pendente']), 2)
            # valor_mao_obra / total_mao_obra no grupo = total das peças enviadas (unitário × qtd)
            g['total_mao_obra'] = g['total_mao_obra_enviada']
            g['valor_mao_obra'] = g['total_mao_obra_enviada']

        romaneios = sorted(
            por_compra.values(),
            key=lambda r: (r['concluido'], -(r['compra_id'] or 0)),
        )
        abertos = [r for r in romaneios if not r['concluido']]
        concluidos = [r for r in romaneios if r['concluido']]
        return Response({
            'terceiro_id': terceiro.id,
            'terceiro_nome': terceiro.nome,
            'resumo': {
                'qtd_enviada': total_enviada,
                'qtd_no_terceiro': total_la,
                'qtd_retornada': total_trazida,
                'valor_mao_obra': float(total_mo_enviada),
                'total_mao_obra': float(total_mo_enviada),
                'total_mao_obra_retornada': float(total_mo_retornada),
                'total_mao_obra_pendente': float(total_mo_pendente),
                'romaneios': len(romaneios),
                'romaneios_abertos': len(abertos),
                'romaneios_concluidos': len(concluidos),
            },
            'fechamento': {
                'qtd_enviada': total_enviada,
                'qtd_retornada': total_trazida,
                'qtd_pendente': total_la,
                'total_mao_obra': float(total_mo_enviada),
                'total_mao_obra_enviada': float(total_mo_enviada),
                'total_mao_obra_retornada': float(total_mo_retornada),
                'total_mao_obra_pendente': float(total_mo_pendente),
                'romaneios_abertos': len(abertos),
                'romaneios_concluidos': len(concluidos),
            },
            'romaneios': romaneios,
            'romaneios_abertos': abertos,
            'romaneios_concluidos': concluidos,
        })


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoCompraItens(APIView):
    """Itens da compra (romaneio) com quantidade já no terceiro."""

    def get(self, request, compra_id):
        try:
            ordem = (
                OrdemCompra.objects
                .select_related('fornecedor')
                .prefetch_related('itens_produtos__produto', 'itens_produtos__terceirizacoes')
                .get(pk=compra_id)
            )
        except OrdemCompra.DoesNotExist:
            return Response({'error': 'Compra não encontrada.'}, status=status.HTTP_404_NOT_FOUND)

        itens = []
        for item in ordem.itens_produtos.all():
            qtd_no_terceiro = _qtd_ainda_no_terceiro_item(item)
            ativos = [
                t for t in item.terceirizacoes.all()
                if t.quantidade_no_terceiro > 0
            ]
            itens.append({
                'id': item.id,
                'produto_id': item.produto_id,
                'produto_nome': item.produto.nome if item.produto_id else '',
                'quantidade': item.quantidade,
                'quantidade_no_terceiro': qtd_no_terceiro,
                'quantidade_disponivel': max(0, item.quantidade - qtd_no_terceiro),
                'terceirizacoes_ativas': [
                    {
                        'id': t.id,
                        'quantidade': t.quantidade,
                        'quantidade_no_terceiro': t.quantidade_no_terceiro,
                        'terceiro_nome': t.nome_terceiro_display,
                        'valor_mao_obra': float(t.valor_mao_obra or 0),
                        'data_envio': t.data_envio.isoformat() if t.data_envio else None,
                        'observacao': t.observacao or '',
                    }
                    for t in ativos
                ],
            })

        return Response({
            'id': ordem.id,
            'fornecedor_id': ordem.fornecedor_id,
            'fornecedor_nome': ordem.fornecedor.nome if ordem.fornecedor_id else '',
            'numero_venda_fornecedor': ordem.numero_venda_fornecedor or '',
            'data': _data_ordem_iso(ordem),
            'cancelada': bool(ordem.cancelada),
            'itens': itens,
        })


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoMarcar(APIView):
    """Adiciona peças de uma compra a um terceiro (pode repetir romaneios no mesmo terceiro)."""

    def post(self, request):
        data = request.data or {}
        compra_id = data.get('compra_id') or data.get('venda_id')
        itens_payload = data.get('itens') or []
        if not compra_id:
            return Response({'compra_id': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        if not itens_payload:
            return Response({'itens': ['Selecione ao menos uma peça.']}, status=status.HTTP_400_BAD_REQUEST)

        try:
            ordem = OrdemCompra.objects.get(pk=compra_id, cancelada=False)
        except OrdemCompra.DoesNotExist:
            return Response({'error': 'Compra não encontrada ou cancelada.'}, status=status.HTTP_404_NOT_FOUND)

        terceiro_id = data.get('terceiro_id') or None
        if not terceiro_id:
            return Response({'terceiro_id': ['Selecione o terceiro.']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            terceiro_obj = Fornecedor.objects.get(pk=terceiro_id)
        except Fornecedor.DoesNotExist:
            return Response({'terceiro_id': ['Fornecedor não encontrado.']}, status=status.HTTP_400_BAD_REQUEST)

        data_envio = _parse_data_request(data.get('data_envio')) or timezone.localdate()
        observacao_geral = (data.get('observacao') or '').strip()[:255]
        valor_mo_geral = _parse_money_br(data.get('valor_mao_obra'), Decimal('0'))

        criadas = []
        erros = []
        for row in itens_payload:
            item_id = row.get('compra_produto_id') or row.get('item_venda_id') or row.get('id')
            if not item_id:
                erros.append('Item sem id.')
                continue
            try:
                item = (
                    CompraProduto.objects
                    .select_related('produto')
                    .prefetch_related('terceirizacoes')
                    .get(pk=item_id, ordem_id=ordem.id)
                )
            except CompraProduto.DoesNotExist:
                erros.append(f'Item #{item_id} não pertence a esta compra.')
                continue

            qtd_ja = _qtd_ainda_no_terceiro_item(item)
            disponivel = max(0, item.quantidade - int(qtd_ja))
            try:
                qtd = int(row.get('quantidade', disponivel))
            except (TypeError, ValueError):
                qtd = disponivel
            if qtd <= 0:
                erros.append(f'{item.produto.nome}: quantidade inválida.')
                continue
            if qtd > disponivel:
                erros.append(
                    f'{item.produto.nome}: só restam {disponivel} para terceirizar '
                    f'(já há {qtd_ja} no terceiro).'
                )
                continue

            obs_item = (row.get('observacao') or observacao_geral or '').strip()[:255]
            valor_mo = _parse_money_br(row.get('valor_mao_obra'), valor_mo_geral)
            if valor_mo < 0:
                valor_mo = Decimal('0')

            peca = PecaTerceirizada.objects.create(
                compra_produto=item,
                quantidade=qtd,
                quantidade_retornada=0,
                valor_mao_obra=valor_mo,
                terceiro=terceiro_obj,
                terceiro_nome='',
                status=PecaTerceirizada.STATUS_NO_TERCEIRO,
                data_envio=data_envio,
                observacao=obs_item,
            )
            criadas.append(_peca_terceirizada_payload(peca))

        if not criadas and erros:
            return Response({'error': '; '.join(erros)}, status=status.HTTP_400_BAD_REQUEST)

        nomes = ', '.join(f"{c['produto_nome']} x{c['quantidade']}" for c in criadas[:8])
        _api_log(
            request,
            "Criar",
            "Terceirizacao",
            f"Terceiro {terceiro_obj.nome} · Compra #{ordem.id}: {len(criadas)} peça(s) — {nomes}",
        )
        return Response(
            {'ok': True, 'criadas': criadas, 'avisos': erros},
            status=status.HTTP_201_CREATED,
        )


def _aplicar_retorno_peca(peca: PecaTerceirizada, qtd: int, data_retorno=None):
    """Aplica retorno em uma peça; retorna qtd aplicada."""
    disponivel = peca.quantidade_no_terceiro
    aplicar = min(max(0, int(qtd)), disponivel)
    if aplicar <= 0:
        return 0
    peca.quantidade_retornada = int(peca.quantidade_retornada or 0) + aplicar
    peca.sincronizar_status()
    if data_retorno and peca.status == PecaTerceirizada.STATUS_RETORNADA:
        peca.data_retorno = data_retorno
    elif peca.quantidade_retornada > 0 and not peca.data_retorno and peca.status == PecaTerceirizada.STATUS_RETORNADA:
        peca.data_retorno = timezone.localdate()
    peca.save(update_fields=['quantidade_retornada', 'status', 'data_retorno'])
    return aplicar


def _resolver_produto_recebido(produto_recebido_id, produto_enviado_id=None):
    """
    Resolve produto diferente que voltou do terceiro.
    Retorna (id, nome) ou (None, '') se for o mesmo / inválido / vazio.
    """
    if produto_recebido_id in (None, '', 0, '0'):
        return None, ''
    try:
        pid = int(produto_recebido_id)
    except (TypeError, ValueError):
        return None, ''
    if produto_enviado_id is not None and int(produto_enviado_id) == pid:
        return None, ''
    prod = Produto.objects.filter(pk=pid).first()
    if not prod:
        return None, ''
    return prod.id, (prod.nome or '')[:255]


def _registrar_historico_retorno(
    request,
    peca: PecaTerceirizada,
    quantidade: int,
    data_retorno,
    observacao='',
    produto_recebido_id=None,
):
    if quantidade <= 0:
        return None
    item = peca.compra_produto
    ordem = item.ordem if item else None
    user = getattr(request, 'user', None)
    usuario_nome = ''
    if user is not None and getattr(user, 'is_authenticated', False):
        usuario_nome = (getattr(user, 'get_full_name', lambda: '')() or getattr(user, 'username', '') or '')[:150]
    valor_mo = peca.valor_mao_obra if peca.valor_mao_obra is not None else 0
    # Produto "do romaneio" na terceirização = efetivo (pode ter sido trocado só nesta aba).
    enviado_id = peca.produto_id_efetivo
    enviado_nome = peca.produto_nome_efetivo if enviado_id else (
        item.produto.nome if item and item.produto_id else ''
    )
    if enviado_nome == '?':
        enviado_nome = ''
    rec_id, rec_nome = _resolver_produto_recebido(produto_recebido_id, enviado_id)
    return RetornoTerceirizacaoHistorico.objects.create(
        peca=peca,
        terceiro=peca.terceiro,
        terceiro_nome=peca.nome_terceiro_display,
        compra_id=ordem.id if ordem else None,
        numero_venda_fornecedor=(ordem.numero_venda_fornecedor or '') if ordem else '',
        produto_id=enviado_id,
        produto_nome=enviado_nome,
        produto_recebido_id=rec_id,
        produto_recebido_nome=rec_nome,
        quantidade=quantidade,
        valor_mao_obra=valor_mo,
        data_retorno=data_retorno or timezone.localdate(),
        observacao=(observacao or '')[:255],
        usuario_nome=usuario_nome,
    )


def _historico_retorno_payload(h: RetornoTerceirizacaoHistorico) -> dict:
    criado = h.criado_em
    criado_iso = None
    if criado:
        tz_br = ZoneInfo('America/Sao_Paulo')
        if timezone.is_naive(criado):
            dt = timezone.make_aware(criado, ZoneInfo('UTC')).astimezone(tz_br)
        else:
            dt = criado.astimezone(tz_br)
        criado_iso = dt.isoformat()
    valor_unit = float(h.valor_mao_obra or 0)
    if valor_unit <= 0 and h.peca_id and h.peca is not None:
        valor_unit = float(h.peca.valor_mao_obra or 0)
    qtd = int(h.quantidade or 0)
    enviado_nome = h.produto_nome or ''
    recebido_id = h.produto_recebido_id
    recebido_nome = (h.produto_recebido_nome or '').strip()
    trocou = bool(recebido_id) and (recebido_id != h.produto_id or (recebido_nome and recebido_nome != enviado_nome))
    return {
        'id': h.id,
        'peca_id': h.peca_id,
        'terceiro_id': h.terceiro_id,
        'terceiro_nome': h.terceiro_nome or (h.terceiro.nome if h.terceiro_id else '—'),
        'compra_id': h.compra_id,
        'numero_venda_fornecedor': h.numero_venda_fornecedor or '',
        'produto_id': h.produto_id,
        'produto_nome': enviado_nome,
        'produto_recebido_id': recebido_id,
        'produto_recebido_nome': recebido_nome,
        'trocou_produto': trocou,
        'quantidade': qtd,
        'valor_mao_obra': valor_unit,
        'valor_mao_obra_total': round(valor_unit * qtd, 2),
        'data_retorno': h.data_retorno.isoformat() if h.data_retorno else None,
        'observacao': h.observacao or '',
        'criado_em': criado_iso,
        'usuario_nome': h.usuario_nome or '',
        'pago': bool(h.pago),
        'pago_em': (
            timezone.localtime(h.pago_em).isoformat()
            if h.pago_em
            else None
        ),
        'pago_usuario_nome': h.pago_usuario_nome or '',
    }


def _usuario_nome_request(request) -> str:
    user = getattr(request, 'user', None)
    if user is not None and getattr(user, 'is_authenticated', False):
        return (getattr(user, 'get_full_name', lambda: '')() or getattr(user, 'username', '') or '')[:150]
    return ''


def _marcar_historico_pago(qs, pago: bool, usuario_nome: str = ''):
    """Marca (ou desmarca) retornos como pagos. Retorna quantidade afetada."""
    now = timezone.now()
    if pago:
        return qs.filter(pago=False).update(
            pago=True,
            pago_em=now,
            pago_usuario_nome=(usuario_nome or '')[:150],
        )
    return qs.filter(pago=True).update(
        pago=False,
        pago_em=None,
        pago_usuario_nome='',
    )


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoHistorico(APIView):
    """Lista anotações de peças trazidas do terceiro (com filtro por período)."""

    def get(self, request):
        qs = (
            RetornoTerceirizacaoHistorico.objects
            .select_related('terceiro', 'peca')
            .order_by('-data_retorno', '-criado_em', '-id')
        )
        terceiro_id = request.GET.get('terceiro_id')
        if terceiro_id:
            qs = qs.filter(terceiro_id=terceiro_id)
        compra_id = request.GET.get('compra_id')
        if compra_id:
            qs = qs.filter(compra_id=compra_id)
        peca_id = request.GET.get('peca_id')
        if peca_id:
            qs = qs.filter(peca_id=peca_id)
        data_inicio = request.GET.get('data_inicio') or request.GET.get('inicio')
        data_fim = request.GET.get('data_fim') or request.GET.get('fim')
        if data_inicio:
            qs = qs.filter(data_retorno__gte=data_inicio)
        if data_fim:
            qs = qs.filter(data_retorno__lte=data_fim)
        # Totais de aberto/pago do período ignoram o filtro "pago" da lista.
        qs_totais = qs
        pago_param = (request.GET.get('pago') or '').strip().lower()
        if pago_param in ('1', 'true', 'sim', 'pago'):
            qs = qs.filter(pago=True)
        elif pago_param in ('0', 'false', 'nao', 'não', 'aberto', 'em_aberto'):
            qs = qs.filter(pago=False)
        try:
            limit = int(request.GET.get('limit') or 100)
        except (TypeError, ValueError):
            limit = 100
        limit = max(1, min(limit, 500))
        # O limite vale só para a lista: os totais (valor a pagar) somam todos os retornos.
        todos_periodo = [_historico_retorno_payload(h) for h in qs_totais]
        todos = [_historico_retorno_payload(h) for h in qs] if qs is not qs_totais else todos_periodo
        itens = todos[:limit]
        em_aberto = [i for i in todos_periodo if not i.get('pago')]
        pagos = [i for i in todos_periodo if i.get('pago')]
        qtd_aberto = sum(int(i.get('quantidade') or 0) for i in em_aberto)
        valor_aberto = round(sum(float(i.get('valor_mao_obra_total') or 0) for i in em_aberto), 2)
        qtd_pago = sum(int(i.get('quantidade') or 0) for i in pagos)
        valor_pago = round(sum(float(i.get('valor_mao_obra_total') or 0) for i in pagos), 2)
        por_terceiro = {}
        for i in em_aberto:
            key = i.get('terceiro_id') or i.get('terceiro_nome') or '—'
            row = por_terceiro.setdefault(key, {
                'terceiro_id': i.get('terceiro_id'),
                'terceiro_nome': i.get('terceiro_nome') or '—',
                'quantidade': 0,
                'valor_mao_obra_total': 0.0,
            })
            row['quantidade'] += int(i.get('quantidade') or 0)
            row['valor_mao_obra_total'] = round(
                row['valor_mao_obra_total'] + float(i.get('valor_mao_obra_total') or 0), 2
            )
        return Response({
            'itens': itens,
            'resumo': {
                'total_registros': len(todos),
                'quantidade': qtd_aberto,
                'valor_mao_obra_total': valor_aberto,
                'quantidade_em_aberto': qtd_aberto,
                'valor_em_aberto': valor_aberto,
                'quantidade_pago': qtd_pago,
                'valor_pago': valor_pago,
                'por_terceiro': list(por_terceiro.values()),
            },
        })


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoHistoricoMarcarPago(APIView):
    """
    Marca retornos como pagos (ou desmarca).
    - ids: lista de IDs do histórico
    - compra_id: marca todos os itens daquele romaneio (compra)
    Opcional: terceiro_id, data_inicio, data_fim para restringir o romaneio.
    """

    def post(self, request):
        data = request.data or {}
        pago = data.get('pago', True)
        if isinstance(pago, str):
            pago = pago.strip().lower() in ('1', 'true', 'sim', 'pago', 'yes')
        else:
            pago = bool(pago)

        usuario_nome = _usuario_nome_request(request)
        qs = RetornoTerceirizacaoHistorico.objects.all()

        ids = data.get('ids') or data.get('historico_ids') or []
        if isinstance(ids, (str, int)):
            ids = [ids]
        ids = [int(x) for x in ids if str(x).isdigit() or isinstance(x, int)]

        compra_id = data.get('compra_id')
        terceiro_id = data.get('terceiro_id')
        data_inicio = data.get('data_inicio') or data.get('inicio')
        data_fim = data.get('data_fim') or data.get('fim')

        if ids:
            qs = qs.filter(id__in=ids)
        elif compra_id not in (None, ''):
            try:
                compra_id = int(compra_id)
            except (TypeError, ValueError):
                return Response({'compra_id': ['Inválido']}, status=status.HTTP_400_BAD_REQUEST)
            if terceiro_id in (None, ''):
                return Response(
                    {
                        'terceiro_id': [
                            'Obrigatório ao pagar o romaneio inteiro, para não marcar outros terceiros.'
                        ]
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            qs = qs.filter(compra_id=compra_id, terceiro_id=terceiro_id)
            if data_inicio:
                qs = qs.filter(data_retorno__gte=data_inicio)
            if data_fim:
                qs = qs.filter(data_retorno__lte=data_fim)
        else:
            return Response(
                {'detail': 'Informe ids ou compra_id (romaneio).'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        afetados = _marcar_historico_pago(qs, pago, usuario_nome)
        # Se pagou por romaneio, garante que NÃO ficou item do mesmo romaneio (fora do filtro de data) —
        # quando compra_id foi enviado sem filtro de data, já marcou tudo.
        # Se veio só ids, e o usuário pediu "pagar romaneio", o front manda compra_id.
        return Response({
            'ok': True,
            'pago': pago,
            'afetados': afetados,
            'compra_id': int(compra_id) if compra_id not in (None, '') else None,
        })


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoHistoricoDetail(APIView):
    """Edita ou remove uma anotação de retorno (corrige quantidade digitada errada)."""

    def patch(self, request, pk):
        try:
            h = (
                RetornoTerceirizacaoHistorico.objects
                .select_related('peca', 'terceiro')
                .get(pk=pk)
            )
        except RetornoTerceirizacaoHistorico.DoesNotExist:
            return Response({'detail': 'Não encontrado'}, status=status.HTTP_404_NOT_FOUND)

        data = request.data or {}
        update_h = []

        if 'quantidade' in data:
            try:
                nova_qtd = int(data.get('quantidade'))
            except (TypeError, ValueError):
                return Response({'quantidade': ['Inválida']}, status=status.HTTP_400_BAD_REQUEST)
            if nova_qtd <= 0:
                return Response(
                    {'quantidade': ['Deve ser maior que zero. Para zerar, exclua o registro.']},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            antiga = int(h.quantidade or 0)
            delta = nova_qtd - antiga
            if delta != 0:
                peca = h.peca
                if peca is None:
                    return Response(
                        {'detail': 'Não é possível ajustar: a peça vinculada foi removida.'},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                atual_ret = int(peca.quantidade_retornada or 0)
                nova_ret = atual_ret + delta
                if nova_ret < 0:
                    return Response(
                        {'quantidade': [
                            f'Não dá para reduzir tanto. Já retornado na peça: {atual_ret}; '
                            f'desta anotação: {antiga}.'
                        ]},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                if nova_ret > int(peca.quantidade or 0):
                    max_desta = antiga + max(0, int(peca.quantidade or 0) - atual_ret)
                    return Response(
                        {'quantidade': [
                            f'Passa do enviado nesta peça ({peca.quantidade}). '
                            f'Máximo nesta anotação: {max_desta}.'
                        ]},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                peca.quantidade_retornada = nova_ret
                peca.sincronizar_status()
                peca.save(update_fields=['quantidade_retornada', 'status', 'data_retorno'])
                h.quantidade = nova_qtd
                update_h.append('quantidade')

        if 'data_retorno' in data:
            raw = data.get('data_retorno')
            if raw in (None, ''):
                return Response({'data_retorno': ['Obrigatória']}, status=status.HTTP_400_BAD_REQUEST)
            try:
                if isinstance(raw, date) and not isinstance(raw, datetime):
                    h.data_retorno = raw
                else:
                    h.data_retorno = date.fromisoformat(str(raw)[:10])
            except (TypeError, ValueError):
                return Response({'data_retorno': ['Data inválida']}, status=status.HTTP_400_BAD_REQUEST)
            update_h.append('data_retorno')

        if 'observacao' in data:
            h.observacao = (str(data.get('observacao') or ''))[:255]
            update_h.append('observacao')

        if 'produto_recebido_id' in data or 'produto_diferente_id' in data:
            raw = data.get('produto_recebido_id', data.get('produto_diferente_id'))
            if raw in (None, '', 0, '0'):
                h.produto_recebido_id = None
                h.produto_recebido_nome = ''
            else:
                rec_id, rec_nome = _resolver_produto_recebido(raw, h.produto_id)
                if not rec_id:
                    return Response(
                        {'produto_recebido_id': ['Produto recebido inválido.']},
                        status=status.HTTP_400_BAD_REQUEST,
                    )
                h.produto_recebido_id = rec_id
                h.produto_recebido_nome = rec_nome
            update_h.extend(['produto_recebido_id', 'produto_recebido_nome'])

        if not update_h:
            return Response({'detail': 'Nada para atualizar'}, status=status.HTTP_400_BAD_REQUEST)

        # dedupe update fields
        update_h = list(dict.fromkeys(update_h))
        h.save(update_fields=update_h)
        _api_log(
            request,
            "Editar",
            "TerceirizacaoHistorico",
            f"#{h.id} {h.produto_nome} · qtd {h.quantidade} · {h.terceiro_nome}",
        )
        return Response(_historico_retorno_payload(h))

    def delete(self, request, pk):
        try:
            h = (
                RetornoTerceirizacaoHistorico.objects
                .select_related('peca')
                .get(pk=pk)
            )
        except RetornoTerceirizacaoHistorico.DoesNotExist:
            return Response({'detail': 'Não encontrado'}, status=status.HTTP_404_NOT_FOUND)

        peca = h.peca
        qtd = int(h.quantidade or 0)
        if peca is not None and qtd > 0:
            nova_ret = max(0, int(peca.quantidade_retornada or 0) - qtd)
            peca.quantidade_retornada = nova_ret
            peca.sincronizar_status()
            peca.save(update_fields=['quantidade_retornada', 'status', 'data_retorno'])

        info = f"#{h.id} {h.produto_nome} x{qtd} · {h.terceiro_nome}"
        h.delete()
        _api_log(request, "Excluir", "TerceirizacaoHistorico", info)
        return Response({'ok': True})


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoRetornar(APIView):
    """
    Registra retorno. Se a qtd passar do romaneio/peça atual e houver o mesmo
    produto em outro romaneio do mesmo terceiro, distribui o excedente.
    """

    def post(self, request):
        data = request.data or {}
        peca_id = data.get('peca_id')
        if not peca_id:
            return Response({'peca_id': ['Obrigatório']}, status=status.HTTP_400_BAD_REQUEST)
        try:
            qtd = int(data.get('quantidade'))
        except (TypeError, ValueError):
            return Response({'quantidade': ['Inválida']}, status=status.HTTP_400_BAD_REQUEST)
        if qtd <= 0:
            return Response({'quantidade': ['Deve ser maior que zero']}, status=status.HTTP_400_BAD_REQUEST)

        try:
            peca = (
                PecaTerceirizada.objects
                .select_related(
                    'compra_produto__produto',
                    'compra_produto__produto__categoria',
                    'compra_produto__ordem',
                    'produto',
                    'produto__categoria',
                    'terceiro',
                )
                .get(pk=peca_id)
            )
        except PecaTerceirizada.DoesNotExist:
            return Response({'error': 'Registro não encontrado.'}, status=status.HTTP_404_NOT_FOUND)

        if not peca.terceiro_id or not peca.compra_produto_id:
            return Response({'error': 'Peça sem terceiro/compra.'}, status=status.HTTP_400_BAD_REQUEST)

        ordem_peca = peca.compra_produto.ordem if peca.compra_produto_id else None
        if ordem_peca is not None and ordem_peca.cancelada:
            return Response(
                {'error': 'Esta peça pertence a uma compra cancelada e não entra no retorno.'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        data_ret = _parse_data_request(data.get('data_retorno')) or timezone.localdate()
        observacao = (data.get('observacao') or '').strip()[:255]
        produto_recebido_raw = data.get('produto_recebido_id')
        if produto_recebido_raw in (None, '', 0, '0'):
            produto_recebido_raw = data.get('produto_diferente_id')
        produto_id = peca.produto_id_efetivo
        rec_id, rec_nome = _resolver_produto_recebido(produto_recebido_raw, produto_id)
        if produto_recebido_raw not in (None, '', 0, '0') and not rec_id:
            return Response(
                {'produto_recebido_id': ['Produto recebido inválido.']},
                status=status.HTTP_400_BAD_REQUEST,
            )
        compra_origem = peca.compra_produto.ordem_id
        disponivel_aqui = peca.quantidade_no_terceiro

        # Outras peças do mesmo produto efetivo no mesmo terceiro, ainda com saldo
        # (ignora compras canceladas — alinhado ao board da terceirização).
        candidatas = list(
            PecaTerceirizada.objects
            .filter(
                terceiro_id=peca.terceiro_id,
                compra_produto__isnull=False,
            )
            .filter(
                Q(compra_produto__ordem__isnull=True) | Q(compra_produto__ordem__cancelada=False)
            )
            .exclude(pk=peca.pk)
            .select_related(
                'compra_produto__ordem',
                'compra_produto__produto',
                'compra_produto__produto__categoria',
                'produto',
                'produto__categoria',
            )
            .order_by('data_envio', 'id')
        )
        outras = [
            o for o in candidatas
            if o.quantidade_no_terceiro > 0 and o.produto_id_efetivo == produto_id
        ]
        total_outros = sum(o.quantidade_no_terceiro for o in outras)
        total_disp = disponivel_aqui + total_outros

        avisos = []
        distribuicao = []
        restante = qtd

        if rec_id and rec_nome:
            avisos.append(
                f'Produto diferente: no terceiro estava '
                f'"{peca.produto_nome_efetivo}", voltou "{rec_nome}". '
                f'O saldo no terceiro baixa o item da lista.'
            )

        if qtd > disponivel_aqui:
            avisos.append(
                f'A quantidade ({qtd}) passa do que resta neste romaneio '
                f'(#{compra_origem or "—"}: {disponivel_aqui}).'
            )

        # 1) aplica nesta peça
        aplicado_aqui = _aplicar_retorno_peca(peca, restante, data_ret)
        restante -= aplicado_aqui
        if aplicado_aqui:
            _registrar_historico_retorno(
                request, peca, aplicado_aqui, data_ret, observacao, produto_recebido_id=rec_id
            )
            distribuicao.append({
                'peca_id': peca.id,
                'compra_id': compra_origem,
                'quantidade': aplicado_aqui,
                'produto_nome': peca.produto_nome_efetivo,
                'produto_recebido_nome': rec_nome or None,
            })

        # 2) excedente → outros romaneios do mesmo produto
        if restante > 0 and outras:
            avisos.append(
                f'Excedente de {restante} será distribuído em outro(s) romaneio(s) com o mesmo produto.'
            )
            for o in outras:
                if restante <= 0:
                    break
                aplicado = _aplicar_retorno_peca(o, restante, data_ret)
                if aplicado:
                    restante -= aplicado
                    _registrar_historico_retorno(
                        request, o, aplicado, data_ret, observacao, produto_recebido_id=rec_id
                    )
                    distribuicao.append({
                        'peca_id': o.id,
                        'compra_id': o.compra_produto.ordem_id if o.compra_produto_id else None,
                        'quantidade': aplicado,
                        'produto_nome': o.produto_nome_efetivo,
                        'produto_recebido_nome': rec_nome or None,
                    })

        excedente = max(0, restante)
        if excedente > 0:
            avisos.append(
                f'Ainda sobrou {excedente} sem onde aplicar '
                f'(disponível total do produto neste terceiro: {total_disp}).'
            )

        # Romaneios concluídos após esta operação
        compra_ids = {d['compra_id'] for d in distribuicao if d.get('compra_id')}
        concluidos = []
        for cid in compra_ids:
            ainda = (
                PecaTerceirizada.objects
                .filter(terceiro_id=peca.terceiro_id, compra_produto__ordem_id=cid)
            )
            if all(x.quantidade_no_terceiro <= 0 for x in ainda):
                concluidos.append(cid)

        aplicado_total = qtd - excedente
        _api_log(
            request,
            "Editar",
            "Terceirizacao",
            f"Retorno {aplicado_total} do produto #{produto_id} no terceiro #{peca.terceiro_id}"
            + (f" (excedente {excedente})" if excedente else ""),
        )
        return Response({
            'ok': True,
            'aplicado': aplicado_total,
            'excedente': excedente,
            'avisos': avisos,
            'distribuicao': distribuicao,
            'romaneios_concluidos': concluidos,
            'disponivel_romaneio': disponivel_aqui,
            'disponivel_total_produto': total_disp,
        })


@method_decorator(csrf_exempt, name='dispatch')
class TerceirizacaoDetail(APIView):
    def get_object(self, pk):
        return (
            PecaTerceirizada.objects
            .select_related(
                'produto',
                'produto__categoria',
                'compra_produto__produto',
                'compra_produto__produto__categoria',
                'compra_produto__fornecedor',
                'compra_produto__ordem__fornecedor',
                'item_venda__produto',
                'item_venda__produto__categoria',
                'item_venda__venda__cliente',
                'terceiro',
            )
            .get(pk=pk)
        )

    def patch(self, request, pk):
        try:
            peca = self.get_object(pk)
        except PecaTerceirizada.DoesNotExist:
            return Response({'error': 'Registro não encontrado.'}, status=status.HTTP_404_NOT_FOUND)

        data = request.data or {}
        update_fields = []

        # Troca o produto só na terceirização (lista + estoque no terceiro), sem mudar a compra.
        if 'produto_id' in data:
            raw = data.get('produto_id')
            if raw in (None, '', 0, '0'):
                peca.produto = None
                update_fields.append('produto')
            else:
                try:
                    pid = int(raw)
                except (TypeError, ValueError):
                    return Response({'produto_id': ['Inválido.']}, status=status.HTTP_400_BAD_REQUEST)
                prod = Produto.objects.filter(pk=pid).first()
                if not prod:
                    return Response({'produto_id': ['Produto não encontrado.']}, status=status.HTTP_400_BAD_REQUEST)
                original_id = None
                if peca.compra_produto_id and peca.compra_produto:
                    original_id = peca.compra_produto.produto_id
                elif peca.item_venda_id and peca.item_venda:
                    original_id = peca.item_venda.produto_id
                # Se escolheu o mesmo da compra, limpa o override
                if original_id is not None and int(original_id) == pid:
                    peca.produto = None
                else:
                    peca.produto = prod
                update_fields.append('produto')

        # Marcar o que o terceiro trouxe (retorno parcial ou total) — preferir /retornar/ para distribuição
        if 'retornar_quantidade' in data or 'quantidade_retornada' in data:
            try:
                if 'retornar_quantidade' in data:
                    add = int(data.get('retornar_quantidade'))
                    nova_ret = int(peca.quantidade_retornada or 0) + add
                else:
                    nova_ret = int(data.get('quantidade_retornada'))
            except (TypeError, ValueError):
                return Response({'retornar_quantidade': ['Quantidade inválida.']}, status=status.HTTP_400_BAD_REQUEST)
            if nova_ret < 0:
                return Response({'retornar_quantidade': ['Não pode ser negativo.']}, status=status.HTTP_400_BAD_REQUEST)
            if nova_ret > int(peca.quantidade):
                return Response(
                    {
                        'retornar_quantidade': [
                            f'Passa do romaneio desta peça (máx. {peca.quantidade}). '
                            'Use o retorno com distribuição entre romaneios.'
                        ]
                    },
                    status=status.HTTP_400_BAD_REQUEST,
                )
            peca.quantidade_retornada = nova_ret
            peca.sincronizar_status()
            update_fields.extend(['quantidade_retornada', 'status', 'data_retorno'])
            if data.get('data_retorno') and peca.status == PecaTerceirizada.STATUS_RETORNADA:
                data_ret = _parse_data_request(data.get('data_retorno'))
                if data_ret:
                    peca.data_retorno = data_ret

        if 'status' in data and 'retornar_quantidade' not in data and 'quantidade_retornada' not in data:
            novo = (data.get('status') or '').strip()
            if novo not in (PecaTerceirizada.STATUS_NO_TERCEIRO, PecaTerceirizada.STATUS_RETORNADA):
                return Response({'status': ['Status inválido.']}, status=status.HTTP_400_BAD_REQUEST)
            if novo == PecaTerceirizada.STATUS_RETORNADA:
                peca.quantidade_retornada = peca.quantidade
                peca.sincronizar_status()
                if data.get('data_retorno'):
                    data_ret = _parse_data_request(data.get('data_retorno'))
                    if data_ret:
                        peca.data_retorno = data_ret
                update_fields.extend(['quantidade_retornada', 'status', 'data_retorno'])
            else:
                peca.status = PecaTerceirizada.STATUS_NO_TERCEIRO
                update_fields.append('status')

        if 'valor_mao_obra' in data:
            peca.valor_mao_obra = _parse_money_br(data.get('valor_mao_obra'), Decimal('0'))
            if peca.valor_mao_obra < 0:
                peca.valor_mao_obra = Decimal('0')
            update_fields.append('valor_mao_obra')

        if 'observacao' in data:
            peca.observacao = (data.get('observacao') or '').strip()[:255]
            update_fields.append('observacao')

        if 'terceiro_id' in data:
            tid = data.get('terceiro_id')
            if tid:
                try:
                    peca.terceiro = Fornecedor.objects.get(pk=tid)
                    peca.terceiro_nome = ''
                except Fornecedor.DoesNotExist:
                    return Response({'terceiro_id': ['Não encontrado.']}, status=status.HTTP_400_BAD_REQUEST)
            else:
                peca.terceiro = None
            update_fields.extend(['terceiro', 'terceiro_nome'])

        if 'quantidade' in data:
            try:
                qtd = int(data.get('quantidade'))
            except (TypeError, ValueError):
                return Response({'quantidade': ['Inválida.']}, status=status.HTTP_400_BAD_REQUEST)
            if qtd <= 0:
                return Response({'quantidade': ['Deve ser maior que zero.']}, status=status.HTTP_400_BAD_REQUEST)
            if qtd < int(peca.quantidade_retornada or 0):
                return Response(
                    {'quantidade': ['Não pode ser menor que a quantidade já retornada.']},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            peca.quantidade = qtd
            peca.sincronizar_status()
            update_fields.extend(['quantidade', 'status', 'data_retorno'])

        if update_fields:
            peca.save(update_fields=list(dict.fromkeys(update_fields)))
            _api_log(
                request,
                "Editar",
                "Terceirizacao",
                f"Peça terceirizada #{pk} atualizada ({', '.join(update_fields)})",
            )
            # Recarrega com produto efetivo (override) para o romaneio na terceirização.
            peca = self.get_object(pk)

        return Response(_peca_terceirizada_payload(peca))

    def delete(self, request, pk):
        try:
            peca = self.get_object(pk)
        except PecaTerceirizada.DoesNotExist:
            return Response({'error': 'Registro não encontrado.'}, status=status.HTTP_404_NOT_FOUND)
        compra_id = peca.compra_produto.ordem_id if peca.compra_produto_id else None
        desc = f"Peça terceirizada #{pk} removida (compra #{compra_id})"
        peca.delete()
        _api_log(request, "Excluir", "Terceirizacao", desc)
        return Response(status=status.HTTP_204_NO_CONTENT)
