from django.db import models
from django.utils import timezone
from decimal import Decimal
from django.contrib.auth.models import User

# ==========================================
# 1. PESSOAS (CLIENTES E FORNECEDORES)
# ==========================================

class Cliente(models.Model):
    ativo = models.BooleanField(default=True, verbose_name="Ativo")
    nome = models.CharField(max_length=200)
    cpf = models.CharField(max_length=14, blank=True, null=True, verbose_name="CPF")
    cnpj = models.CharField(max_length=18, blank=True, null=True, verbose_name="CNPJ")
    telefone = models.CharField(max_length=20, blank=True)
    chave_pix = models.CharField(max_length=100, blank=True, null=True, verbose_name="Chave PIX")
    endereco = models.TextField(blank=True, null=True, verbose_name="Endereço (legado)")
    logradouro = models.CharField(max_length=200, blank=True, null=True, verbose_name="Rua")
    bairro = models.CharField(max_length=100, blank=True, null=True)
    numero = models.CharField(max_length=20, blank=True, null=True, verbose_name="Número")
    ponto_referencia = models.CharField(max_length=200, blank=True, null=True, verbose_name="Ponto de referência")
    cep = models.CharField(max_length=9, blank=True, null=True)
    cidade = models.CharField(max_length=100, blank=True, null=True)
    estado = models.CharField(max_length=2, blank=True, null=True, verbose_name="UF")

    def __str__(self):
        return self.nome

    @property
    def saldo_devedor(self):
        # Soma total das vendas não canceladas menos o que ele já pagou
        total_vendas = sum(
            v.total_venda for v in self.vendas.filter(cancelada=False)
        )
        total_pagos = sum(p.valor for p in self.pagamentos.all())
        return Decimal(total_vendas) - Decimal(total_pagos)

class Fornecedor(models.Model):
    ativo = models.BooleanField(default=True, verbose_name="Ativo")
    nome = models.CharField(max_length=200)
    cpf = models.CharField(max_length=14, blank=True, null=True, verbose_name='CPF')
    cnpj = models.CharField(max_length=18, blank=True, null=True, verbose_name='CNPJ')
    telefone = models.CharField(max_length=20, blank=True)
    chave_pix = models.CharField(max_length=100, blank=True, null=True, verbose_name="Chave PIX")
    endereco = models.TextField(blank=True, null=True, verbose_name="Endereço (legado)")
    logradouro = models.CharField(max_length=200, blank=True, null=True, verbose_name="Rua")
    bairro = models.CharField(max_length=100, blank=True, null=True)
    numero = models.CharField(max_length=20, blank=True, null=True, verbose_name="Número")
    ponto_referencia = models.CharField(max_length=200, blank=True, null=True, verbose_name="Ponto de referência")
    cep = models.CharField(max_length=9, blank=True, null=True)
    cidade = models.CharField(max_length=100, blank=True, null=True)
    estado = models.CharField(max_length=2, blank=True, null=True, verbose_name="UF")
    eh_terceiro = models.BooleanField(
        default=False,
        verbose_name='É terceiro (terceirização)',
        help_text='Se marcado, aparece como opção de terceiro na aba Terceirização.',
    )

    def __str__(self):
        return self.nome

    @property
    def saldo_devedor(self):
        z = Decimal("0")

        def _conta_linha(c):
            if c.ordem_id is None:
                return True
            return not c.ordem.cancelada

        total_compras = sum(
            (c.total_compra for c in self.compras_produtos.select_related('ordem').all() if _conta_linha(c)),
            z,
        )
        total_pagos = sum((p.valor for p in self.pagamentos_feitos.all()), z)
        return total_compras - total_pagos

# ==========================================
# 2. PRODUTOS (venda, revenda e insumos)
# ==========================================

class Produto(models.Model):
    ativo = models.BooleanField(default=True, verbose_name="Ativo")
    nome = models.CharField(max_length=200)
    categoria = models.ForeignKey(
        'CategoriaProduto',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='produtos'
    )
    # Insumo (ex-material): comprado para fabricação; revenda/fabricado continuam como antes.
    eh_insumo = models.BooleanField(default=False, verbose_name="Insumo")
    revenda = models.BooleanField(default=False, verbose_name="Revenda")
    fabricado = models.BooleanField(default=False, verbose_name="Fabricado")
    fornecedor = models.ForeignKey(
        Fornecedor,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='produtos',
    )
    preco_custo = models.DecimalField(max_digits=14, decimal_places=4, default=0.00)
    preco_fabricacao = models.DecimalField(
        max_digits=14,
        decimal_places=4,
        null=True,
        blank=True,
        help_text="Opcional: preço usado só no custo de insumos de fabricados. Compras/estoque usam preco_custo.",
    )
    mao_obra_unitaria = models.DecimalField(max_digits=14, decimal_places=4, default=0.00)
    margem_lucro_percent = models.DecimalField(max_digits=10, decimal_places=4, default=0.00)
    preco_venda = models.DecimalField(max_digits=14, decimal_places=4, default=0.00)
    descricao = models.TextField(blank=True, null=True)
    estoque_atual = models.PositiveIntegerField(default=0)

    def preco_para_insumo(self):
        """Custo unitário na composição de produtos fabricados."""
        if self.preco_fabricacao is not None:
            return self.preco_fabricacao
        return self.preco_custo

    def __str__(self):
        return f"[{self.id}] {self.nome}"


class ProdutoInsumo(models.Model):
    """Insumos (produtos) necessários para fabricar um produto e quantidade por unidade."""
    produto = models.ForeignKey(Produto, on_delete=models.PROTECT, related_name='insumos')
    insumo = models.ForeignKey(
        Produto,
        on_delete=models.PROTECT,
        related_name='usado_em_fabricacoes',
    )
    quantidade = models.DecimalField(max_digits=12, decimal_places=4, default=1)

    class Meta:
        unique_together = [('produto', 'insumo')]

    def __str__(self):
        return f"{self.produto.nome} - {self.insumo.nome} ({self.quantidade})"
# ==========================================
# 3. TRANSAÇÕES DE VENDA (CLIENTES)
# ==========================================

class Venda(models.Model):
    cliente = models.ForeignKey(Cliente, on_delete=models.PROTECT, related_name='vendas')
    data_lancamento = models.DateTimeField(
        default=timezone.now,
        verbose_name='Data de lançamento',
        help_text='Momento em que a venda foi registrada no sistema (não altera com a data da venda).',
    )
    data_venda = models.DateTimeField(
        default=timezone.now,
        verbose_name='Data da venda',
        help_text='Data da operação de venda (pode ser ajustada após salvar).',
    )
    cancelada = models.BooleanField(default=False, verbose_name="Cancelada")
    observacao = models.TextField(blank=True, verbose_name="Observação")
    marcada_paga = models.BooleanField(
        default=False,
        verbose_name="Marcada como paga",
        help_text="Controle manual no detalhe do cliente; não substitui pagamentos lançados.",
    )

    def __str__(self):
        return f"Venda {self.id} - {self.cliente.nome}"

    @property
    def total_venda(self):
        return sum(item.total_item for item in self.itens.all())

class ItemVenda(models.Model):
    """Item da venda: preço e quantidade são snapshot no momento da venda (alterar Produto.preco_venda depois não muda linhas antigas)."""
    venda = models.ForeignKey(Venda, on_delete=models.CASCADE, related_name='itens')
    produto = models.ForeignKey(Produto, on_delete=models.PROTECT)
    quantidade = models.PositiveIntegerField(default=1)
    preco_unitario = models.DecimalField(max_digits=18, decimal_places=5)
    preco_custo_unitario = models.DecimalField(
        max_digits=14,
        decimal_places=4,
        null=True,
        blank=True,
        verbose_name='Custo unitário (snapshot)',
        help_text='Custo do produto no momento da venda; usado no relatório de lucros.',
    )

    def save(self, *args, **kwargs):
        if self.preco_custo_unitario is None and self.produto_id:
            pc = Produto.objects.filter(pk=self.produto_id).values_list('preco_custo', flat=True).first()
            self.preco_custo_unitario = pc if pc is not None else Decimal('0')
        super().save(*args, **kwargs)

    @property
    def total_item(self):
        return self.quantidade * self.preco_unitario


class PecaTerceirizada(models.Model):
    """Peça de uma compra (romaneio) enviada a terceiro para produção."""
    STATUS_NO_TERCEIRO = 'no_terceiro'
    STATUS_RETORNADA = 'retornada'
    STATUS_CHOICES = [
        (STATUS_NO_TERCEIRO, 'No terceiro'),
        (STATUS_RETORNADA, 'Retornada'),
    ]

    compra_produto = models.ForeignKey(
        'CompraProduto',
        on_delete=models.CASCADE,
        related_name='terceirizacoes',
        null=True,
        blank=True,
    )
    # Legado (primeira versão usava venda); mantido nullable para migração suave.
    item_venda = models.ForeignKey(
        ItemVenda,
        on_delete=models.CASCADE,
        related_name='terceirizacoes',
        null=True,
        blank=True,
    )
    # Só na terceirização: troca o SKU exibido/estocado no terceiro sem alterar a compra.
    produto = models.ForeignKey(
        'Produto',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='pecas_terceirizadas',
        verbose_name='Produto na terceirização',
        help_text='Se preenchido, substitui o produto da compra só neste controle (ex.: 45x10 → 40x10).',
    )
    quantidade = models.PositiveIntegerField(default=1, verbose_name='Qtd enviada')
    quantidade_retornada = models.PositiveIntegerField(
        default=0,
        verbose_name='Qtd já trazida de volta',
    )
    valor_mao_obra = models.DecimalField(
        max_digits=12,
        decimal_places=2,
        default=Decimal('0'),
        verbose_name='Mão de obra unitária',
        help_text='Valor cobrado pelo terceiro por peça. Total = unitário × quantidade.',
    )
    terceiro = models.ForeignKey(
        Fornecedor,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='pecas_terceirizadas',
        verbose_name='Terceiro (fornecedor)',
    )
    terceiro_nome = models.CharField(
        max_length=200,
        blank=True,
        verbose_name='Nome do terceiro',
        help_text='Usado quando não há fornecedor cadastrado.',
    )
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default=STATUS_NO_TERCEIRO
    )
    data_envio = models.DateField(default=timezone.now)
    data_retorno = models.DateField(null=True, blank=True)
    observacao = models.CharField(max_length=255, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'Peça terceirizada'
        verbose_name_plural = 'Peças terceirizadas'
        ordering = ['-data_envio', '-id']

    def __str__(self):
        nome = self.produto_nome_efetivo
        return f"{nome} x{self.quantidade} ({self.get_status_display()})"

    @property
    def quantidade_no_terceiro(self):
        return max(0, int(self.quantidade) - int(self.quantidade_retornada or 0))

    @property
    def nome_terceiro_display(self):
        if self.terceiro_id:
            return self.terceiro.nome
        return (self.terceiro_nome or '').strip() or '—'

    @property
    def produto_efetivo(self):
        """Produto usado na terceirização (override ou o da compra/venda)."""
        if self.produto_id:
            return self.produto
        item = self.compra_produto or self.item_venda
        return getattr(item, 'produto', None) if item else None

    @property
    def produto_id_efetivo(self):
        pe = self.produto_efetivo
        return pe.id if pe is not None else None

    @property
    def produto_nome_efetivo(self):
        pe = self.produto_efetivo
        if pe is not None:
            return pe.nome or '?'
        return '?'

    def sincronizar_status(self):
        """Atualiza status conforme qtd ainda no terceiro."""
        if self.quantidade_no_terceiro <= 0:
            self.status = self.STATUS_RETORNADA
            if not self.data_retorno:
                self.data_retorno = timezone.localdate()
        else:
            self.status = self.STATUS_NO_TERCEIRO
            if self.quantidade_retornada == 0:
                self.data_retorno = None


class RetornoTerceirizacaoHistorico(models.Model):
    """Histórico de cada anotação de peças trazidas do terceiro."""
    peca = models.ForeignKey(
        PecaTerceirizada,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='historico_retornos',
    )
    terceiro = models.ForeignKey(
        Fornecedor,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='historico_retornos_terceirizacao',
    )
    terceiro_nome = models.CharField(max_length=200, blank=True)
    compra_id = models.PositiveIntegerField(null=True, blank=True)
    numero_venda_fornecedor = models.CharField(max_length=64, blank=True, default='')
    produto_id = models.PositiveIntegerField(null=True, blank=True)
    produto_nome = models.CharField(max_length=255, blank=True)
    # Quando o terceiro devolve outro SKU (ex.: enviou 45x10, voltou 40x10).
    produto_recebido_id = models.PositiveIntegerField(null=True, blank=True)
    produto_recebido_nome = models.CharField(max_length=255, blank=True, default='')
    quantidade = models.PositiveIntegerField()
    valor_mao_obra = models.DecimalField(
        max_digits=12, decimal_places=4, default=0,
        help_text='Valor unitário de mão de obra no momento do retorno',
    )
    data_retorno = models.DateField(default=timezone.now)
    observacao = models.CharField(max_length=255, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)
    usuario_nome = models.CharField(max_length=150, blank=True)
    pago = models.BooleanField(default=False, db_index=True)
    pago_em = models.DateTimeField(null=True, blank=True)
    pago_usuario_nome = models.CharField(max_length=150, blank=True)

    class Meta:
        verbose_name = 'Histórico retorno terceirização'
        verbose_name_plural = 'Históricos retorno terceirização'
        ordering = ['-criado_em', '-id']

    def __str__(self):
        return f"{self.produto_nome} x{self.quantidade} ({self.data_retorno})"


class Pagamento(models.Model):
    cliente = models.ForeignKey(Cliente, on_delete=models.PROTECT, related_name='pagamentos')
    valor = models.DecimalField(max_digits=10, decimal_places=2)
    data_pagamento = models.DateField(default=timezone.now)
    metodo = models.CharField(max_length=50, default='Pix')
    observacao = models.CharField(max_length=255, blank=True)
    conta = models.ForeignKey('financeiro.ContaBanco', on_delete=models.SET_NULL, null=True, blank=True, related_name='pagamentos_cliente')


class PrecoClienteProduto(models.Model):
    """Preço específico que um cliente paga por um produto (cadastrado pelo chefe)."""
    cliente = models.ForeignKey(Cliente, on_delete=models.PROTECT, related_name='precos_produtos')
    produto = models.ForeignKey(Produto, on_delete=models.PROTECT, related_name='precos_por_cliente')
    preco = models.DecimalField(max_digits=18, decimal_places=5)

    class Meta:
        unique_together = [('cliente', 'produto')]
        verbose_name = 'Preço cliente × produto'
        verbose_name_plural = 'Preços cliente × produto'

    def __str__(self):
        return f"{self.cliente.nome} — {self.produto.nome}: R$ {self.preco}"


class PrecificacaoShopee(models.Model):
    """Planilha de precificação Shopee; cada usuário só vê as próprias (chefe pode optar por outro)."""

    usuario = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="precificacoes_shopee",
    )
    nome = models.CharField(max_length=200)
    mes_referencia = models.CharField(max_length=7, blank=True, default="")
    nf_percent = models.CharField(max_length=20, default="70")
    imposto_percent = models.CharField(max_length=20, default="10")
    linhas = models.JSONField(default=list)
    criado_em = models.DateTimeField(auto_now_add=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-atualizado_em"]
        verbose_name = "Precificação Shopee"
        verbose_name_plural = "Precificações Shopee"
        unique_together = [("usuario", "nome")]

    def __str__(self):
        return f"{self.nome} ({self.usuario_id})"

    def save(self, *args, **kwargs):
        from .shopee_custos import limpar_cache_planilhas

        if self.pk:
            # antes de mudar: semanas já fechadas guardam o gasto que valia nelas
            from .shopee_sync import congelar_todas_as_lojas

            limpar_cache_planilhas()
            congelar_todas_as_lojas()
        super().save(*args, **kwargs)
        # semana atual passa a usar os valores novos na hora
        limpar_cache_planilhas()


class ShopeeLoja(models.Model):
    """Loja Shopee na Open Platform — credenciais e tokens OAuth (apenas chefe).

    O usuário informa só: nome, partner_id, partner_key, redirect_url.
    shop_id, merchant_id e tokens vêm do callback OAuth.
    """

    AMBIENTE_SANDBOX = "sandbox"
    AMBIENTE_PRODUCAO = "producao"
    AMBIENTE_CHOICES = [
        (AMBIENTE_SANDBOX, "Sandbox (teste)"),
        (AMBIENTE_PRODUCAO, "Produção"),
    ]

    nome = models.CharField(max_length=200)
    partner_id = models.CharField(max_length=64, blank=True, default="")
    partner_key = models.CharField(max_length=256, blank=True, default="")
    redirect_url = models.CharField(max_length=500, blank=True, default="")
    ambiente = models.CharField(
        max_length=16,
        choices=AMBIENTE_CHOICES,
        default=AMBIENTE_PRODUCAO,
        verbose_name="Ambiente Open Platform",
    )
    # Preenchidos automaticamente após OAuth
    shop_id = models.CharField(max_length=64, blank=True, default="")
    merchant_id = models.CharField(max_length=64, blank=True, default="")
    access_token = models.TextField(blank=True, default="")
    refresh_token = models.TextField(blank=True, default="")
    token_expires_at = models.DateTimeField(null=True, blank=True)
    conectado = models.BooleanField(default=False)
    # Imposto sobre a venda (igual à precificação): receita × nf% × imposto%
    nf_percent = models.DecimalField(
        max_digits=6, decimal_places=2, default=0,
        help_text="Percentual da venda que sai com nota fiscal.",
    )
    imposto_percent = models.DecimalField(
        max_digits=6, decimal_places=2, default=0,
        help_text="Alíquota de imposto sobre a parte com nota.",
    )
    precificacao_id = models.IntegerField(
        null=True, blank=True,
        help_text="Planilha de precificação usada para importar custos desta loja.",
    )
    criado_em = models.DateTimeField(auto_now_add=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["nome", "id"]
        verbose_name = "Loja Shopee"
        verbose_name_plural = "Lojas Shopee"

    def __str__(self):
        return self.nome or f"Loja Shopee #{self.pk}"

    @property
    def tem_credenciais_app(self):
        return bool(
            (self.nome or "").strip()
            and (self.partner_id or "").strip()
            and (self.partner_key or "").strip()
            and (self.redirect_url or "").strip()
        )

    @property
    def oauth_completo(self):
        return bool(
            self.tem_credenciais_app
            and (self.shop_id or "").strip()
            and (self.access_token or "").strip()
            and (self.refresh_token or "").strip()
        )


class PrecificacaoTiktok(models.Model):
    """Planilha de precificação TikTok Shop; cada usuário só vê as próprias (chefe pode optar por outro).

    Taxas TikTok Shop Brasil (a partir de 15/07/2026):
      - Abaixo de R$ 50: comissão 10% + tarifa fixa R$ 4/item
      - R$ 50 ou mais: comissão 6% + tarifa fixa R$ 6/item
      - PTE (frete grátis): 6% (cap R$ 50/produto)
      - Comissão de afiliado: definida pelo vendedor (geralmente 8–15%)
    O front aplica faixas automáticas; campos aqui servem para override manual.
    """

    usuario = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="precificacoes_tiktok",
    )
    nome = models.CharField(max_length=200)
    mes_referencia = models.CharField(max_length=7, blank=True, default="")
    nf_percent = models.CharField(max_length=20, default="70")
    imposto_percent = models.CharField(max_length=20, default="10")
    afiliado_percent = models.CharField(max_length=20, default="0")
    comissao_percent = models.CharField(max_length=20, default="6")
    comissao_cap = models.CharField(max_length=20, default="50")
    tarifa_item = models.CharField(max_length=20, default="4")
    pte_percent = models.CharField(max_length=20, default="6")
    pte_cap = models.CharField(max_length=20, default="50")
    participar_pte = models.BooleanField(default=True)
    linhas = models.JSONField(default=list)
    criado_em = models.DateTimeField(auto_now_add=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-atualizado_em"]
        verbose_name = "Precificação TikTok Shop"
        verbose_name_plural = "Precificações TikTok Shop"
        unique_together = [("usuario", "nome")]

    def __str__(self):
        return f"{self.nome} ({self.usuario_id})"


# ==========================================
# 4. TRANSAÇÕES DE COMPRA (FORNECEDORES)
# ==========================================

class OrdemCompra(models.Model):
    """Ordem de compra (uma compra com N itens), como Venda com ItemVenda."""
    fornecedor = models.ForeignKey(Fornecedor, on_delete=models.PROTECT, related_name='ordens_compra')
    data_lancamento = models.DateTimeField(
        default=timezone.now,
        verbose_name='Data de lançamento',
        help_text='Momento em que a ordem foi registrada no sistema.',
    )
    data_compra = models.DateTimeField(
        default=timezone.now,
        verbose_name='Data da compra',
        help_text='Data da operação de compra (pode ser ajustada após salvar).',
    )
    cancelada = models.BooleanField(default=False, verbose_name='Cancelada')
    numero_venda_fornecedor = models.CharField(
        max_length=64,
        blank=True,
        default='',
        verbose_name='Nº venda do fornecedor',
        help_text='Número do pedido/nota de venda emitida pelo fornecedor (controle anti-duplicidade).',
    )
    marcada_paga = models.BooleanField(
        default=False,
        verbose_name='Marcada como paga',
        help_text='Controle manual no detalhe do fornecedor.',
    )
    ultima_alteracao_observacao = models.TextField(
        blank=True,
        default='',
        verbose_name='Última observação de alteração',
        help_text='Texto da última alteração (data, itens, exclusão, etc.) para exibição no sistema.',
    )
    ultima_alteracao_em = models.DateTimeField(
        null=True,
        blank=True,
        verbose_name='Data da última alteração',
    )

    class Meta:
        ordering = ['-data_compra']

    def __str__(self):
        return f"Ordem #{self.id} - {self.fornecedor.nome}"

    @property
    def total_ordem(self):
        return sum(item.total_compra for item in self.itens_produtos.all())


class CompraProduto(models.Model):
    """Compra de produto (insumo ou revenda) vinculada a fornecedor. Snapshot de preço na nota."""
    produto = models.ForeignKey(Produto, on_delete=models.PROTECT)
    fornecedor = models.ForeignKey(Fornecedor, on_delete=models.PROTECT, related_name='compras_produtos')
    quantidade = models.PositiveIntegerField()
    preco_no_dia = models.DecimalField(max_digits=18, decimal_places=5)
    data_lancamento = models.DateTimeField(default=timezone.now, verbose_name='Data de lançamento')
    data_compra = models.DateTimeField(default=timezone.now, verbose_name='Data da compra')
    ordem = models.ForeignKey(
        OrdemCompra,
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name='itens_produtos',
    )
    marcada_paga = models.BooleanField(
        default=False,
        verbose_name='Marcada como paga (avulsa)',
        help_text='Só para linha sem ordem; com ordem, usa a marcação da ordem.',
    )

    @property
    def total_compra(self):
        return self.quantidade * self.preco_no_dia
class PagamentoFornecedor(models.Model):
    fornecedor = models.ForeignKey(Fornecedor, on_delete=models.PROTECT, related_name='pagamentos_feitos')
    valor = models.DecimalField(max_digits=10, decimal_places=2)
    data_pagamento = models.DateTimeField(auto_now_add=True)
    metodo = models.CharField(max_length=50, default='Pix')
    observacao = models.CharField(max_length=255, blank=True)
    conta = models.ForeignKey('financeiro.ContaBanco', on_delete=models.SET_NULL, null=True, blank=True, related_name='pagamentos_fornecedor')


class MovimentoCaixa(models.Model):
    """Entradas e saídas genéricas (ex.: saída "fita dupla face R$10", entrada avulsa)."""
    ENTRADA = 'entrada'
    SAIDA = 'saida'
    TIPO_CHOICES = [(ENTRADA, 'Entrada'), (SAIDA, 'Saída')]
    tipo = models.CharField(max_length=10, choices=TIPO_CHOICES)
    descricao = models.CharField(max_length=255)
    valor = models.DecimalField(max_digits=10, decimal_places=2)
    data = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-data']


class AjusteEstoqueProduto(models.Model):
    """Histórico de ajustes de estoque (contagem / definição de quantidade atual)."""
    produto = models.ForeignKey(Produto, on_delete=models.PROTECT, related_name='ajustes_estoque')
    quantidade = models.PositiveIntegerField()
    observacao = models.CharField(max_length=255, blank=True)
    data = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-data']

class DividaGeral(models.Model):
    """Dívidas fixas (aluguel, funcionários, governo, etc.) que entram no total a pagar."""
    nome = models.CharField(max_length=200)
    valor = models.DecimalField(max_digits=12, decimal_places=2)

    class Meta:
        ordering = ['nome']
        verbose_name = 'Dívida geral'
        verbose_name_plural = 'Dívidas gerais'

    def __str__(self):
        return f'{self.nome} — R$ {self.valor}'


class Funcionario(models.Model):
    """Funcionário: cadastro, salário, horas extras e controle de pagamentos."""
    ativo = models.BooleanField(default=True, verbose_name="Ativo")
    nome = models.CharField(max_length=200)
    salario = models.DecimalField(max_digits=12, decimal_places=2, default=0, verbose_name="Salário")
    observacao = models.TextField(blank=True, null=True, verbose_name="Observações")

    class Meta:
        ordering = ['nome']
        verbose_name = 'Funcionário'
        verbose_name_plural = 'Funcionários'

    def __str__(self):
        return self.nome

    @property
    def total_horas_extras(self):
        from django.db.models import Sum
        r = self.horas_extras.aggregate(s=Sum('valor_total'))
        return r['s'] or Decimal('0')

    @property
    def total_pago(self):
        from django.db.models import Sum
        r = self.pagamentos.aggregate(s=Sum('valor'))
        return r['s'] or Decimal('0')

    @property
    def saldo_devedor(self):
        """Salário + horas extras - total já pago."""
        return (Decimal(self.salario) + self.total_horas_extras) - self.total_pago


class FuncionarioHoraExtra(models.Model):
    """Horas extras (ou bônus) do funcionário."""
    funcionario = models.ForeignKey(Funcionario, on_delete=models.CASCADE, related_name='horas_extras')
    quantidade_horas = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    valor_hora = models.DecimalField(max_digits=10, decimal_places=2, default=0)
    valor_total = models.DecimalField(max_digits=12, decimal_places=2, default=0)
    data_referencia = models.DateField(null=True, blank=True)
    observacao = models.CharField(max_length=255, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-criado_em']

    def save(self, *args, **kwargs):
        if self.valor_total == 0 and self.quantidade_horas and self.valor_hora:
            self.valor_total = self.quantidade_horas * self.valor_hora
        super().save(*args, **kwargs)


class FuncionarioPagamento(models.Model):
    """Registro de pagamento ao funcionário (data e valor pago)."""
    funcionario = models.ForeignKey(Funcionario, on_delete=models.CASCADE, related_name='pagamentos')
    data_pagamento = models.DateField()
    valor = models.DecimalField(max_digits=12, decimal_places=2)
    observacao = models.CharField(max_length=255, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-data_pagamento', '-id']


class OutrosAReceber(models.Model):
    """Valores a receber de outras fontes (e-commerce, marketplace, etc.)."""
    descricao = models.CharField(max_length=255)
    valor = models.DecimalField(max_digits=12, decimal_places=2)
    data_prevista = models.DateField(null=True, blank=True)

    class Meta:
        ordering = ['-data_prevista', '-id']

    def __str__(self):
        return f'{self.descricao} — R$ {self.valor}'


class ContaBanco(models.Model):
    """Conta bancária com saldo atual (atualizado pelas movimentações)."""
    ativo = models.BooleanField(default=True, verbose_name="Ativo")
    nome = models.CharField(max_length=100)
    saldo_atual = models.DecimalField(max_digits=12, decimal_places=2, default=0)

    class Meta:
        ordering = ['nome']

    def __str__(self):
        return self.nome


class MovimentoBanco(models.Model):
    """Entrada ou saída na conta bancária."""
    ENTRADA = 'entrada'
    SAIDA = 'saida'
    TIPO_CHOICES = [(ENTRADA, 'Entrada'), (SAIDA, 'Saída')]
    conta = models.ForeignKey(ContaBanco, on_delete=models.PROTECT, related_name='movimentacoes')
    tipo = models.CharField(max_length=10, choices=TIPO_CHOICES)
    descricao = models.CharField(max_length=255)
    valor = models.DecimalField(max_digits=12, decimal_places=2)
    data = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-data']


# ==========================================
# 5. REGISTRO DE IMPRESSÕES (ORDENS / FECHAMENTOS)
# ==========================================


class RegistroImpressao(models.Model):
    """Cópia do HTML gerado na impressão (venda, compra, fechamentos)."""

    class Tipo(models.TextChoices):
        VENDA = 'venda', 'Venda'
        COMPRA = 'compra', 'Compra'
        FECHAMENTO_CLIENTE = 'fechamento_cliente', 'Fechamento cliente'
        FECHAMENTO_CLIENTE_SELECAO = 'fechamento_cliente_selecao', 'Fechamento cliente (seleção)'
        FECHAMENTO_FORNECEDOR = 'fechamento_fornecedor', 'Fechamento fornecedor'
        FECHAMENTO_FORNECEDOR_SELECAO = 'fechamento_fornecedor_selecao', 'Fechamento fornecedor (seleção)'

    tipo = models.CharField(max_length=48, choices=Tipo.choices)
    titulo = models.CharField(max_length=255, blank=True)
    html = models.TextField()
    meta = models.JSONField(default=dict, blank=True)
    criado_em = models.DateTimeField(auto_now_add=True)
    usuario = models.ForeignKey(
        User, on_delete=models.SET_NULL, null=True, blank=True, related_name='impressoes_registradas'
    )

    class Meta:
        ordering = ['-criado_em']

    def __str__(self):
        return f"{self.get_tipo_display()} — {self.titulo or self.pk}"


# ==========================================
# 6. LOGS
# ==========================================

class LogSistema(models.Model):
    data = models.DateTimeField(auto_now_add=True)
    usuario = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True)
    acao = models.CharField(max_length=255)
    tabela = models.CharField(max_length=100)
    detalhes = models.TextField()

    class Meta:
        ordering = ['-data']


# ==========================================
# 7. PERFIL (CHEFE / FUNCIONÁRIO)
# ==========================================

class PerfilUsuario(models.Model):
    """Perfil: 1 = Chefe, 2 = Funcionário, 3 = Cliente (só precificação própria)."""
    ROLE_CHEFE = '1'
    ROLE_FUNCIONARIO = '2'
    ROLE_CLIENTE = '3'
    ROLE_CHOICES = [
        (ROLE_CHEFE, 'Chefe'),
        (ROLE_FUNCIONARIO, 'Funcionário'),
        (ROLE_CLIENTE, 'Cliente'),
    ]

    user = models.OneToOneField(User, on_delete=models.CASCADE, related_name='perfil_financeiro')
    role = models.CharField(max_length=20, choices=ROLE_CHOICES, default=ROLE_FUNCIONARIO)
    nome_exibicao = models.CharField(max_length=100, blank=True)
    # Funcionário: precisa marcar para acessar precificação. Cliente: sempre True.
    pode_precificar = models.BooleanField(default=False)

    class Meta:
        verbose_name = 'Perfil usuário'
        verbose_name_plural = 'Perfis de usuário'

    def __str__(self):
        return f"{self.user.username} ({self.get_role_display()})"

    @property
    def is_chefe(self):
        return self.role == self.ROLE_CHEFE

    @property
    def is_cliente(self):
        return self.role == self.ROLE_CLIENTE

    @property
    def pode_acessar_precificacao(self):
        if self.is_chefe or self.is_cliente:
            return True
        return bool(self.pode_precificar)


class CategoriaProduto(models.Model):
    ativo = models.BooleanField(default=True, verbose_name="Ativo")
    TIPO_PRODUTO = 'produto'
    TIPO_MATERIAL = 'material'
    TIPO_CHOICES = [
        (TIPO_PRODUTO, 'Categoria de Produto'),
        (TIPO_MATERIAL, 'Categoria de Insumo'),
    ]
    nome = models.CharField(max_length=200)
    tipo = models.CharField(max_length=20, choices=TIPO_CHOICES, default=TIPO_PRODUTO)
    descricao = models.TextField(blank=True, null=True)

    class Meta:
        ordering = ['tipo', 'nome']
        unique_together = [['nome', 'tipo']]

    def __str__(self):
        return self.nome

class ShopeePedido(models.Model):
    """Pedido sincronizado da Shopee (v2.order + v2.payment.get_escrow_detail)."""

    loja = models.ForeignKey(ShopeeLoja, on_delete=models.CASCADE, related_name="pedidos")
    order_sn = models.CharField(max_length=64)
    status = models.CharField(max_length=32, blank=True, default="")
    criado_em_shopee = models.DateTimeField(null=True, blank=True, db_index=True)
    atualizado_em_shopee = models.DateTimeField(null=True, blank=True)
    pago_em = models.DateTimeField(null=True, blank=True)
    enviar_ate = models.DateTimeField(
        null=True, blank=True, db_index=True, help_text="ship_by_date — prazo da Shopee para despachar."
    )
    coletado_em = models.DateTimeField(
        null=True, blank=True, help_text="pickup_done_time — quando o pedido foi levado/coletado."
    )
    comprador = models.CharField(max_length=200, blank=True, default="")
    transportadora = models.CharField(max_length=200, blank=True, default="")
    metodo_pagamento = models.CharField(max_length=100, blank=True, default="")
    # Valores (R$)
    total_pago_comprador = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    receita_produtos = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    comissao = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    taxa_servico = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    taxa_transacao = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    taxa_afiliados = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    repasse = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        null=True,
        blank=True,
        help_text="escrow_amount — valor que a Shopee repassa ao vendedor.",
    )
    repasse_detalhe = models.JSONField(default=dict, blank=True)
    itens = models.JSONField(default=list, blank=True)
    # Gasto de cada item salvo quando a semana do pedido fecha: mudar a precificação depois
    # não altera o lucro de semanas passadas. {"item:model": {"c": "123.45", "i": true}, "_imp": "0.07"}
    custos_congelados = models.JSONField(default=dict, blank=True)
    custos_congelados_ok = models.BooleanField(default=False, db_index=True)
    sincronizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-criado_em_shopee", "-id"]
        unique_together = [("loja", "order_sn")]
        verbose_name = "Pedido Shopee"
        verbose_name_plural = "Pedidos Shopee"

    def __str__(self):
        return f"{self.order_sn} ({self.status})"


class ShopeeVinculoProduto(models.Model):
    """Liga um anúncio/variação da Shopee a um Produto do sistema (para custo)."""

    loja = models.ForeignKey(ShopeeLoja, on_delete=models.CASCADE, related_name="vinculos")
    item_id = models.CharField(max_length=32)
    model_id = models.CharField(max_length=32, blank=True, default="0")
    item_nome = models.CharField(max_length=300, blank=True, default="")
    model_nome = models.CharField(max_length=300, blank=True, default="")
    sku = models.CharField(max_length=120, blank=True, default="")
    produto = models.ForeignKey(
        Produto,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="vinculos_shopee",
    )
    quantidade_por_venda = models.DecimalField(
        max_digits=10,
        decimal_places=3,
        default=1,
        help_text="Quantas unidades do produto saem por unidade vendida (kits).",
    )
    ORIGEM_MANUAL = "manual"
    ORIGEM_PRECIFICACAO = "precificacao"
    ORIGEM_COMPOSICAO = "composicao"
    ORIGEM_CHOICES = [
        (ORIGEM_MANUAL, "Manual"),
        (ORIGEM_PRECIFICACAO, "Precificação"),
        (ORIGEM_COMPOSICAO, "Materiais"),
    ]
    custo_origem = models.CharField(max_length=20, blank=True, default="", choices=ORIGEM_CHOICES)
    custo_unitario = models.DecimalField(
        max_digits=14, decimal_places=4, null=True, blank=True,
        help_text="Custo por unidade vendida (manual ou importado da precificação).",
    )
    custo_referencia = models.CharField(max_length=250, blank=True, default="")
    # Ligação com a precificação: o gasto é recalculado da planilha sempre que ela muda.
    precificacao = models.ForeignKey(
        "PrecificacaoShopee", on_delete=models.SET_NULL, null=True, blank=True, related_name="+"
    )
    precificacao_descricao = models.CharField(max_length=200, blank=True, default="")
    precificacao_unidade = models.PositiveIntegerField(null=True, blank=True)
    atualizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("loja", "item_id", "model_id")]
        ordering = ["item_nome", "model_nome"]
        verbose_name = "Vínculo produto Shopee"
        verbose_name_plural = "Vínculos produto Shopee"

    def __str__(self):
        return f"{self.item_nome} / {self.model_nome}"


class ShopeeVinculoMaterial(models.Model):
    """Material gasto por unidade vendida de uma variação (ex.: kit 200 → 200 ripados)."""

    vinculo = models.ForeignKey(ShopeeVinculoProduto, on_delete=models.CASCADE, related_name="materiais")
    material = models.ForeignKey(Produto, on_delete=models.CASCADE, related_name="usos_shopee")
    quantidade = models.DecimalField(max_digits=12, decimal_places=3, default=1)
    principal = models.BooleanField(
        default=False,
        help_text="Material principal do grupo (aplicado em lote por família/cor).",
    )

    class Meta:
        ordering = ["-principal", "id"]
        verbose_name = "Material da variação Shopee"
        verbose_name_plural = "Materiais das variações Shopee"

    def __str__(self):
        return f"{self.quantidade} × {self.material_id}"


class ShopeeAdsDia(models.Model):
    """Gasto diário com Shopee Ads (v2.ads.get_all_cpc_ads_daily_performance)."""

    loja = models.ForeignKey(ShopeeLoja, on_delete=models.CASCADE, related_name="ads_dias")
    data = models.DateField()
    gasto = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    impressoes = models.IntegerField(default=0)
    cliques = models.IntegerField(default=0)
    pedidos = models.IntegerField(default=0)
    gmv = models.DecimalField(max_digits=14, decimal_places=2, default=0)
    sincronizado_em = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = [("loja", "data")]
        ordering = ["-data"]
        verbose_name = "Ads Shopee (dia)"
        verbose_name_plural = "Ads Shopee (dias)"

    def __str__(self):
        return f"{self.loja_id} {self.data}: {self.gasto}"
